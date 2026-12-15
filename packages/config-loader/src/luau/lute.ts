/// <reference path="./content.d.ts" />

import type { ExecException } from "node:child_process";
import * as path from "node:path";

import type { ConfigValue } from "../config-value.ts";
import type { LutePorts } from "../ports.ts";
import {
	ERROR_SENTINEL,
	FUNCTIONS_SENTINEL,
	type LuauEvaluation,
	type LuauKeyPath,
	readCallResults,
	readEvaluation,
	VALUE_SENTINEL,
} from "./bootstrap-output.ts";
import bootstrapSource from "./bootstrap.luau";
import type { LuauLiteral } from "./eval-literals.ts";
import { isSupportedLuteVersion, SUPPORTED_LUTE_MAJOR } from "./lute-version.ts";

const [DEFAULT_BINARY, RUN_SUBCOMMAND] = ["lute", "run"] as const;
const SHARED_BINARY_VARIABLE = "LUTE_PATH";
const CONFIG_DIRECTORY_ALIAS = "luau-config-directory";
const LUTE_EVALUATION_TIMEOUT = 30_000;

export interface LuteBinary {
	readonly path: string;
	readonly variable: string;
}

export interface LuauFunctionCallRequest {
	readonly binary: LuteBinary;
	readonly calls: ReadonlyArray<LuauFunctionCall>;
	readonly configFile: string;
}

export interface LuteEvaluationRequest {
	readonly binary: LuteBinary;
	readonly configFile: string;
	readonly unreadable: {
		readonly line: number;
		readonly syntax: string;
	};
}

interface LuauFunctionCall {
	readonly below: ConfigValue;
	readonly path: LuauKeyPath;
}

interface BootstrapRun {
	readonly binary: LuteBinary;
	readonly calls?: ReadonlyArray<LuauFunctionCall>;
	readonly configFile: string;
}

interface LuteRun {
	readonly error: ExecException | null;
	readonly stderr: string;
	readonly stdout: string;
}

export function findLuteBinary(
	environment: Readonly<Record<string, string | undefined>>,
	variable: string,
): LuteBinary {
	for (const name of [variable, SHARED_BINARY_VARIABLE]) {
		const value = environment[name];
		if (value !== undefined && value !== "") {
			return { path: value, variable };
		}
	}

	return { path: DEFAULT_BINARY, variable };
}

export async function evaluateWithLuteAsync(
	request: LuteEvaluationRequest,
	ports: LutePorts,
): Promise<LuauEvaluation> {
	await assertLuteVersionAsync(request, ports);
	const { binary, configFile } = request;
	return readEvaluation({
		configFile,
		run: await runBootstrapAsync({ binary, configFile }, ports),
	});
}

export async function callLuauFunctionsAsync(
	request: LuauFunctionCallRequest,
	ports: LutePorts,
): Promise<Array<LuauLiteral>> {
	const run = await runBootstrapAsync(request, ports);
	return readCallResults({ configFile: request.configFile, run });
}

function renderBootstrap(): string {
	return bootstrapSource
		.replaceAll("__CONFIG_DIRECTORY_ALIAS__", () => CONFIG_DIRECTORY_ALIAS)
		.replaceAll("__ERROR_SENTINEL__", () => ERROR_SENTINEL)
		.replaceAll("__FUNCTIONS_SENTINEL__", () => FUNCTIONS_SENTINEL)
		.replaceAll("__VALUE_SENTINEL__", () => VALUE_SENTINEL);
}

function writeBootstrap({
	configFile,
	directory,
	fileSystem,
}: {
	readonly configFile: string;
	readonly directory: string;
	readonly fileSystem: LutePorts["fileSystem"];
}): string {
	const bootstrapFile = path.join(directory, "bootstrap.luau");
	fileSystem.writeFileSync(bootstrapFile, renderBootstrap());
	const configDirectory = path.dirname(configFile).replaceAll(path.win32.sep, "/");
	fileSystem.writeFileSync(
		path.join(directory, ".luaurc"),
		JSON.stringify({ aliases: { [CONFIG_DIRECTORY_ALIAS]: configDirectory } }),
	);

	return bootstrapFile;
}

async function runLuteAsync(
	{ childProcess }: LutePorts,
	{ args, binary, cwd }: { args: Array<string>; binary: string; cwd?: string },
): Promise<LuteRun> {
	return new Promise<LuteRun>((resolve) => {
		childProcess.execFile(
			binary,
			args,
			{ cwd, encoding: "utf-8", timeout: LUTE_EVALUATION_TIMEOUT, windowsHide: true },
			// eslint-disable-next-line better-max-params/better-max-params -- Node fixes the execFile callback signature.
			(error, stdout, stderr) => {
				resolve({ error, stderr, stdout });
			},
		);
	});
}

function timeoutError(configFile: string): Error {
	return new Error(
		`Luau config ${configFile} did not finish in lute within ${String(LUTE_EVALUATION_TIMEOUT)}ms.`,
	);
}

async function runBootstrapAsync(
	{ binary, calls, configFile }: BootstrapRun,
	ports: LutePorts,
): Promise<LuteRun> {
	const { fileSystem } = ports;
	const directory = fileSystem.mkdtempSync(
		path.join(ports.temporaryDirectory, "config-loader-luau-"),
	);
	try {
		const args = [
			RUN_SUBCOMMAND,
			writeBootstrap({ configFile, directory, fileSystem }),
			path.basename(configFile, ".luau"),
		];
		if (calls !== undefined) {
			const callsFile = path.join(directory, "calls.json");
			fileSystem.writeFileSync(callsFile, JSON.stringify(calls));
			args.push(callsFile);
		}

		const run = await runLuteAsync(ports, {
			args,
			binary: binary.path,
			cwd: path.dirname(configFile),
		});
		if (run.error?.killed === true) {
			throw timeoutError(configFile);
		}

		return run;
	} finally {
		fileSystem.rmSync(directory, { recursive: true });
	}
}

function installHint(binary: LuteBinary): string {
	return `Install lute ${String(SUPPORTED_LUTE_MAJOR)}.x (https://github.com/luau-lang/lute) or set ${binary.variable} to its path.`;
}

async function assertLuteVersionAsync(
	{ binary, configFile, unreadable }: LuteEvaluationRequest,
	ports: LutePorts,
): Promise<void> {
	const { error, stdout } = await runLuteAsync(ports, {
		args: ["--version"],
		binary: binary.path,
	});
	if (error?.code === "ENOENT") {
		throw new Error(
			`Luau config ${configFile}:${String(unreadable.line)} holds ${unreadable.syntax}, which needs lute to run, and "${binary.path}" was not found. ${installHint(binary)}`,
		);
	}

	if (error?.killed === true) {
		throw timeoutError(configFile);
	}

	if (error !== null) {
		throw new Error(
			`Luau config ${configFile} needs lute, but "${binary.path} --version" failed: ${error.message}`,
		);
	}

	const printed = stdout.trim();
	if (!isSupportedLuteVersion(printed)) {
		throw new Error(
			`Luau config ${configFile} needs lute ${String(SUPPORTED_LUTE_MAJOR)}.x, but "${binary.path} --version" printed "${printed}". ${installHint(binary)}`,
		);
	}
}
