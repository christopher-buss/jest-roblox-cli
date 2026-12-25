import type { JestResult } from "@isentinel/jest-roblox/api";

import { type } from "arktype";
import { type ChildProcess, execFile, execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import nodeProcess from "node:process";
import { assert, inject, onTestFinished } from "vitest";

import { buildCliEnvironment } from "#test/helpers/e2e/cli-environment.ts";
import { absolutizeEscapingProjectPaths } from "#test/helpers/e2e/project-path-rewrite.ts";
import { createSandboxDirectory } from "#test/helpers/e2e/sandbox-root.ts";
import { writeRbxtsCompiledOutput } from "#test/helpers/rbxts-compiled-fixture.ts";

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

interface RunningCli {
	child: ChildProcess;
	result: Promise<ExecResult>;
}

interface RunCliOptions {
	cwd?: string;
	env?: Record<string, string | undefined>;
	timeoutMs?: number;
}

const BIN = path.resolve(__dirname, "../../../bin/jest-roblox.js");

const BUILT_CLI = path.resolve(__dirname, "../../../dist/cli.mjs");

const BUILT_ENTRIES = import.meta.resolve("#test/helpers/e2e/built-entries.mjs");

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

export function startCli(args: Array<string>, cwdOrOptions?: RunCliOptions | string): RunningCli {
	return startExec({
		args: [...cliLauncher(), ...withIsolatedBackend(args)],
		command: nodeProcess.execPath,
		cwdOrOptions,
	});
}

export async function runCliAsync(
	args: Array<string>,
	cwdOrOptions?: RunCliOptions | string,
): Promise<ExecResult> {
	return startCli(args, cwdOrOptions).result;
}

export async function runSeaBundleAsync(
	args: Array<string>,
	cwdOrOptions?: RunCliOptions | string,
): Promise<ExecResult> {
	return startExec({
		args: [SEA_BUNDLE, ...withIsolatedBackend(args)],
		command: "node",
		cwdOrOptions,
	}).result;
}

export async function runSeaExecutableAsync(
	args: Array<string>,
	cwdOrOptions?: RunCliOptions | string,
): Promise<ExecResult> {
	const extension = nodeProcess.platform === "win32" ? ".exe" : "";
	const command = path.resolve(__dirname, `../../../dist/sea/jest-roblox${extension}`);
	return startExec({ args: withIsolatedBackend(args), command, cwdOrOptions }).result;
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

function cliLauncher(): Array<string> {
	if (nodeProcess.env["NX_TASK_TARGET_TARGET"] !== "e2e") {
		return [BIN];
	}

	assert(existsSync(BUILT_CLI), `The build of the e2e target did not write ${BUILT_CLI}`);
	return ["--import", BUILT_ENTRIES, BIN];
}

function signalExitCode(signal: NodeJS.Signals | null | undefined): number {
	return signal === null || signal === undefined ? 1 : 128 + os.constants.signals[signal];
}

function startExec({
	args,
	command,
	cwdOrOptions,
}: {
	args: Array<string>;
	command: string;
	cwdOrOptions: RunCliOptions | string | undefined;
}): RunningCli {
	const options = normalizeRunOptions(cwdOrOptions);
	const { promise: result, resolve } = Promise.withResolvers<ExecResult>();
	const child = execFile(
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

			const { code } = error;
			const exitCode = typeof code === "number" ? code : signalExitCode(error.signal);
			resolve({ exitCode, stderr, stdout });
		},
	);
	return { child, result };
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
	writeRbxtsCompiledOutput(sandboxPath, { mkdirSync, writeFileSync });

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

function withIsolatedBackend(args: Array<string>): Array<string> {
	const hasBackend = args.some(
		(argument) => argument === "--backend" || argument.startsWith("--backend="),
	);
	return hasBackend ? args : ["--backend", "open-cloud", ...args];
}
