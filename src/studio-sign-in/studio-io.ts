import * as path from "node:path";

import type { StudioCliLauncher } from "../backends/studio/cli/cli-types.ts";
import type { acquireSignInGateAsync } from "../backends/studio/cli/sign-in-gate.ts";
import { listStudioLogs } from "../backends/studio/cli/watch/studio-log.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import type { ChildProcessRunner } from "../process/child-process.ts";
import type { SignInIo } from "./sign-in.ts";

export interface StudioSignInMachine {
	readonly acquireSignInGateAsync: typeof acquireSignInGateAsync;
	readonly childProcess: ChildProcessRunner;
	readonly environment: NodeJS.ProcessEnv;
	readonly fileSystem: FileSystem;
	readonly launch: StudioCliLauncher;
	readonly logDirectory: string | undefined;
	readonly now: () => number;
	readonly platform: NodeJS.Platform;
	readonly sleepAsync: (ms: number) => Promise<void>;
	readonly stateDirectory: string;
	readonly studioPath: string;
}

export function studioSignInIo(machine: StudioSignInMachine): SignInIo {
	const { fileSystem } = machine;
	return {
		acquireGateAsync: async (maxWaitMs, signal) => {
			const release = await machine.acquireSignInGateAsync({ maxWaitMs, signal });
			return release instanceof Error ? release : { [Symbol.dispose]: release };
		},
		launchStudio: () => launchPlainStudio(machine),
		listLogs: () => listStudioLogs(fileSystem, machine.logDirectory),
		now: machine.now,
		readText: (file) => readText(fileSystem, file),
		sleepAsync: machine.sleepAsync,
	};
}

function launchPlainStudio(machine: StudioSignInMachine): AsyncDisposable {
	const { stateDirectory } = machine;
	const studio = machine.launch({
		args: [],
		childProcess: machine.childProcess,
		environment: machine.environment,
		fileSystem: machine.fileSystem,
		headed: false,
		hiddenDesktop: true,
		outputFile: path.join(stateDirectory, "sign-in.log"),
		placeFile: path.join(stateDirectory, "sign-in.rbxl"),
		platform: machine.platform,
		runScriptFile: path.join(stateDirectory, "sign-in.luau"),
		studioPath: machine.studioPath,
	});
	return {
		[Symbol.asyncDispose]: async () => {
			await studio.kill();
		},
	};
}

function readText(fileSystem: FileSystem, file: string): string {
	try {
		return fileSystem.readFileSync(file, "utf-8");
	} catch {
		return "";
	}
}
