import type { RemoteRunner, RunnerCredentials } from "@isentinel/roblox-runner";
import { createUploadWaitObserver } from "@isentinel/roblox-runner";

import process from "node:process";

import { isPollTimeout } from "../../../errors/error-chain.ts";
import type { FileSystem } from "../../../file-system/file-system.ts";
import type { RunProgress } from "../../../progress/run-progress.ts";
import { describePlaceFile } from "../../../progress/stages.ts";
import { BOOT_PROBE_SCRIPT } from "../../../protocol/backends/open-cloud.ts";
import type { RunSettings } from "../../interface.ts";
import { isNotFoundError } from "./failures.ts";
import type { UploadCacheTarget } from "./upload-cache.ts";
import {
	hashPlaceFile,
	invalidateCachedVersion,
	readCachedVersion,
	writeCachedVersion,
} from "./upload-cache.ts";

const BOOT_PROBE_TASK_TIMEOUT_MS = 10_000;

export interface VersionContext {
	bootProven: boolean;
	versionNumber: number;
}

export interface UploadOutcome {
	fromCache: boolean;
	hash: string | undefined;
	uploadMs: number;
	versionNumber: number;
}

export class PlaceVersionGate {
	private readonly fileSystem: FileSystem;
	private readonly runner: RemoteRunner;

	constructor({ fileSystem, runner }: { fileSystem: FileSystem; runner: RemoteRunner }) {
		this.fileSystem = fileSystem;
		this.runner = runner;
	}

	public async executeWithCachedUploadAsync<T>(
		{
			rootDirectory,
			target,
			upload,
		}: {
			rootDirectory: string;
			target: UploadCacheTarget;
			upload: UploadOutcome;
		},
		executeAsync: (uploadOutcome: UploadOutcome) => Promise<T>,
	): Promise<T> {
		try {
			return await executeAsync(upload);
		} catch (err) {
			if (!upload.fromCache || !isNotFoundError(err)) {
				throw err;
			}

			process.stderr.write(
				"Warning: Open Cloud returned 404; clearing the upload cache without restarting dispatched tests.\n",
			);
			invalidateCachedVersion({ fileSystem: this.fileSystem, rootDirectory, target });
			throw err;
		}
	}

	public async uploadOrReuseAsync({
		config,
		progress,
		target,
	}: {
		config: RunSettings;
		progress: RunProgress;
		target: UploadCacheTarget;
	}): Promise<UploadOutcome> {
		// Never write the cache here: only `verifyBootAsync` may record an entry.
		const start = Date.now();
		const { fileSystem } = this;
		const { rootDir: rootDirectory, uploadCache: canCache } = config;
		const hash = canCache ? hashPlaceFile(target.placeFilePath, fileSystem) : undefined;
		if (hash !== undefined) {
			const cached = readCachedVersion({ fileSystem, hash, rootDirectory, target });
			if (cached !== undefined) {
				progress.note("upload", `cache hit, version ${cached.toString()}`);
				return {
					fromCache: true,
					hash,
					uploadMs: Date.now() - start,
					versionNumber: cached,
				};
			}
		}

		const done = progress.begin("upload", describePlaceFile(target.placeFilePath, fileSystem));
		const upload = await this.runner.uploadPlaceAsync({
			onAdmissionWait: createUploadWaitObserver(progress.note.bind(progress, "upload")),
			placeFilePath: target.placeFilePath,
		});
		done(`version ${upload.versionNumber.toString()}`);

		return {
			fromCache: false,
			hash,
			uploadMs: Date.now() - start,
			versionNumber: upload.versionNumber,
		};
	}

	public async verifyBootAsync({
		config,
		progress,
		target,
		upload,
	}: {
		config: RunSettings;
		progress: RunProgress;
		target: UploadCacheTarget;
		upload: UploadOutcome;
	}): Promise<boolean> {
		const budget = config.bootProbeTimeout;
		if (budget === 0 || upload.fromCache) {
			return false;
		}

		const done = progress.begin("boot", `version ${upload.versionNumber.toString()}`);
		const booted = await this.probeBootAsync({ budget, upload });
		if (booted !== String(upload.versionNumber)) {
			const reason =
				booted === undefined
					? `no boot probe completed within ${String(Math.round(budget / 1000))}s`
					: `the boot probe reported ${JSON.stringify(booted)}`;
			throw new Error(
				`Place version ${String(upload.versionNumber)} is boot unverified: ${reason}. No tests were submitted.`,
			);
		}

		done();
		if (upload.hash !== undefined) {
			writeCachedVersion({
				entry: {
					hash: upload.hash,
					versionNumber: upload.versionNumber,
				},
				fileSystem: this.fileSystem,
				rootDirectory: config.rootDir,
				target,
			});
		}

		return true;
	}

	private async probeBootAsync(options: {
		budget: number;
		upload: UploadOutcome;
	}): Promise<string | undefined> {
		return (
			(await this.submitBootProbeAsync(options)) ?? (await this.submitBootProbeAsync(options))
		);
	}

	private async submitBootProbeAsync({
		budget,
		upload,
	}: {
		budget: number;
		upload: UploadOutcome;
	}): Promise<string | undefined> {
		try {
			const result = await this.runner.executeScriptAsync({
				placeVersion: upload.versionNumber,
				pollBudget: budget,
				script: BOOT_PROBE_SCRIPT,
				timeout: Math.min(BOOT_PROBE_TASK_TIMEOUT_MS, budget),
			});
			return result.outputs[0] ?? "";
		} catch (err) {
			if (!isPollTimeout(err)) {
				throw err;
			}

			return undefined;
		}
	}
}

export function toCacheTarget(
	credentials: RunnerCredentials,
	placeFilePath: string,
): UploadCacheTarget {
	return {
		placeFilePath,
		placeId: credentials.placeId,
		universeId: credentials.universeId,
	};
}
