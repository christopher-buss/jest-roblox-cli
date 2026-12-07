import type { JestResult } from "@isentinel/jest-roblox/api";

import { type } from "arktype";
import { execFile, execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import nodeProcess from "node:process";
import { assert, inject, onTestFinished } from "vitest";

import {
	buildCliEnvironment,
	hermeticEnvironment,
} from "#test/helpers/integration/cli-environment.ts";
import { absolutizeEscapingProjectPaths } from "#test/helpers/integration/project-path-rewrite.ts";
import { writeRbxtsCompiledOutput } from "#test/helpers/integration/rbxts-compiled-fixture.ts";
import { createSandboxDirectory } from "#test/helpers/integration/sandbox-root.ts";

export const RUN_TIMEOUT_MS = 60_000;

export interface JestEnvelopePayload {
	runner: { setup: number };
	success: true;
	value: JestResult;
}

interface ExecResult {
	exitCode: number;
	stderr: string;
	stdout: string;
}

interface RunCliOptions {
	cwd?: string;
	env?: Record<string, string | undefined>;
	timeoutMs?: number;
}

const BIN = path.resolve(__dirname, "../../../bin/jest-roblox.js");

const SEA_BUNDLE = path.resolve(__dirname, "../../../dist/sea/sea-entry.cjs");

const mergedResultSchema = type({ testResults: type({ testFilePath: "string" }).array() });

const execFailureSchema = type({
	"status?": "number | null",
	"stderr?": "string",
	"stdout?": "string",
});

export function runCli(args: Array<string>, cwdOrOptions?: RunCliOptions | string): ExecResult {
	const options = normalizeRunOptions(cwdOrOptions);

	try {
		const stdout = execFileSync("node", [BIN, ...withIsolatedBackend(args)], {
			cwd: options.cwd,
			encoding: "utf-8",
			env: buildCliEnvironment(options.env),
			timeout: options.timeoutMs ?? 30_000,
			windowsHide: true,
		});
		return { exitCode: 0, stderr: "", stdout };
	} catch (err) {
		const failure = execFailureSchema(err);
		if (failure instanceof type.errors) {
			throw err;
		}

		return {
			exitCode: failure.status ?? 1,
			stderr: failure.stderr ?? "",
			stdout: failure.stdout ?? "",
		};
	}
}

export async function runCliAsync(
	args: Array<string>,
	cwdOrOptions?: RunCliOptions | string,
): Promise<ExecResult> {
	return execCliAsync({
		args: [BIN, ...withIsolatedBackend(args)],
		command: "node",
		cwdOrOptions,
	});
}

export async function runSeaBundleAsync(
	args: Array<string>,
	cwdOrOptions?: RunCliOptions | string,
): Promise<ExecResult> {
	return execCliAsync({
		args: [SEA_BUNDLE, ...withIsolatedBackend(args)],
		command: "node",
		cwdOrOptions,
	});
}

export async function runSeaExecutableAsync(
	args: Array<string>,
	cwdOrOptions?: RunCliOptions | string,
): Promise<ExecResult> {
	const extension = nodeProcess.platform === "win32" ? ".exe" : "";
	const command = path.resolve(__dirname, `../../../dist/sea/jest-roblox${extension}`);
	return execCliAsync({ args: withIsolatedBackend(args), command, cwdOrOptions });
}

export function readJsonSync(filePath: string): JSONValue {
	return JSON.parse(readFileSync(filePath, "utf-8"));
}

export function rojoOnPath(): boolean {
	return inject("rojoOnPath");
}

export function readMergedTestFilePaths(filePath: string): Array<string> {
	const merged = mergedResultSchema.assert(readJsonSync(filePath));
	return merged.testResults.map((file) => file.testFilePath);
}

function normalizeRunOptions(options: RunCliOptions | string | undefined): RunCliOptions {
	return typeof options === "string" ? { cwd: options } : (options ?? {});
}

function signalExitCode(signal: NodeJS.Signals | null | undefined): number {
	return signal === null || signal === undefined ? 1 : 128 + os.constants.signals[signal];
}

async function execCliAsync({
	args,
	command,
	cwdOrOptions,
}: {
	args: Array<string>;
	command: string;
	cwdOrOptions: RunCliOptions | string | undefined;
}): Promise<ExecResult> {
	const options = normalizeRunOptions(cwdOrOptions);

	return new Promise((resolve) => {
		execFile(
			command,
			args,
			{
				cwd: options.cwd,
				encoding: "utf-8",
				env: buildCliEnvironment(options.env),
				maxBuffer: 16 * 1024 * 1024,
				timeout: options.timeoutMs ?? 30_000,
				windowsHide: true,
			},
			(error, stdout, stderr) => {
				if (error === null) {
					resolve({ exitCode: 0, stderr, stdout });
					return;
				}

				const status = "code" in error ? error.code : undefined;

				resolve({
					exitCode: typeof status === "number" ? status : signalExitCode(error.signal),
					stderr,
					stdout,
				});
			},
		);
	});
}

const FIXTURE_RUN_ARTIFACTS = new Set([".jest-roblox", "coverage"]);
const FIXTURE_CLEANUP_TIMEOUT = 60_000;

export function createFixtureSandbox(sourcePath: string): string {
	const directory = createSandboxDirectory();
	onTestFinished(async () => {
		await rm(directory, { force: true, maxRetries: 5, recursive: true });
	}, FIXTURE_CLEANUP_TIMEOUT);
	const sandboxPath = path.join(directory, path.basename(sourcePath));
	cpSync(sourcePath, sandboxPath, {
		filter: (source) => !FIXTURE_RUN_ARTIFACTS.has(path.basename(source)),
		recursive: true,
	});
	absolutizeEscapingProjectPaths({ sandboxDirectory: sandboxPath, sourceDirectory: sourcePath });
	return sandboxPath;
}

export function patchSandboxConfig(sandbox: string, fields: string): void {
	const configPath = path.join(sandbox, "jest.config.ts");
	const source = readFileSync(configPath, "utf-8");
	const patched = source.replace(
		"defineConfig({",
		() => `defineConfig({
	${fields}`,
	);
	assert(patched !== source, "config patch matched nothing in the fixture config");
	writeFileSync(configPath, patched);
}

export function createRbxtsFixtureSandbox(sourcePath: string): string {
	const sandboxPath = createFixtureSandbox(sourcePath);
	writeRbxtsCompiledOutput(sandboxPath);

	return sandboxPath;
}

export function buildMixedOutput(payload: JestEnvelopePayload): string {
	return [
		"Booting fake Roblox runner",
		JSON.stringify(payload),
		"Finished fake Roblox runner",
	].join("\n");
}

// eslint-disable-next-line flawless/max-lines-per-function -- Returns a cohesive single object; splitting would scatter the fields and make it harder to see the shape.
export function buildPassingPayload(): JestEnvelopePayload {
	return {
		runner: {
			setup: 0.1,
		},
		success: true,
		value: {
			numFailedTests: 0,
			numPassedTests: 1,
			numPendingTests: 0,
			numTotalTests: 1,
			startTime: 1_710_000_000_000,
			success: true,
			testResults: [
				{
					numFailingTests: 0,
					numPassingTests: 1,
					numPendingTests: 0,
					testFilePath: "ReplicatedStorage/shared/example.spec",
					testResults: [
						{
							ancestorTitles: ["example"],
							duration: 12,
							failureMessages: [],
							fullName: "example greets",
							status: "passed",
							title: "greets",
						},
					],
				},
			],
		},
	};
}

export function buildPassingJestOutput(snapshotWrites?: Record<string, string>): string {
	return JSON.stringify({
		...(snapshotWrites === undefined ? {} : { runner: { snapshotWrites } }),
		numFailedTests: 0,
		numPassedTests: 1,
		numPendingTests: 0,
		numTotalTests: 1,
		startTime: 0,
		success: true,
		testResults: [],
	});
}

export function createOpenCloudEnvironment(baseUrl: string): NonNullable<RunCliOptions["env"]> {
	return {
		JEST_ROBLOX_OPEN_CLOUD_BASE_URL: baseUrl,
		ROBLOX_OPEN_CLOUD_API_KEY: "test-api-key",
		ROBLOX_PLACE_ID: "456",
		ROBLOX_UNIVERSE_ID: "123",
	};
}

export function hostStudioEnvironment(): Record<string, string | undefined> {
	return Object.fromEntries(
		Object.keys(hermeticEnvironment()).map((key) => [key, nodeProcess.env[key]]),
	);
}

export function isStudioOnHost(): boolean {
	const directory = createSandboxDirectory();
	try {
		mkdirSync(path.join(directory, "src"));
		writeFileSync(path.join(directory, "src", "probe.spec.luau"), "return {}\n");
		writeFileSync(
			path.join(directory, "jest.config.luau"),
			'return { luauRoots = { "src" }, placeFile = "game.rbxl", test = {} }\n',
		);
		const probe = runCli(["--backend", "auto", "--experimental-vm-parallel", "999"], {
			cwd: directory,
			env: hostStudioEnvironment(),
		});
		return probe.stderr.includes("Backend: studio-cli");
	} finally {
		rmSync(directory, { force: true, recursive: true });
	}
}

function withIsolatedBackend(args: Array<string>): Array<string> {
	const hasBackend = args.some(
		(argument) => argument === "--backend" || argument.startsWith("--backend="),
	);
	return hasBackend ? args : ["--backend", "open-cloud", ...args];
}
