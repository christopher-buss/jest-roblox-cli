import type { Except } from "type-fest";

import type { ChildProcessRunner } from "../../../utils/child-process.ts";
import type { FileSystem } from "../../../utils/file-system.ts";

export interface StudioCliProcess {
	kill: () => Promise<void> | void;
	killOnLockRelease: (graceCapMs: number) => void;
	onError: (listener: (error: Error) => void) => void;
	onExit: (listener: () => void) => void;
	onStudioExit?: ((listener: () => void) => void) | undefined;
	studioLogDirectory?: string | undefined;
}

export interface StudioCliLaunchRequest {
	args: Array<string>;
	childProcess: ChildProcessRunner;
	environment: NodeJS.ProcessEnv;
	fileSystem: FileSystem;
	headed: boolean;
	hiddenDesktop: boolean;
	outputFile: string;
	placeFile: string;
	platform: NodeJS.Platform;
	runScriptFile: string;
	studioPath: string;
}

export type StudioCliLauncher = (request: StudioCliLaunchRequest) => StudioCliProcess;

export type StudioRunLauncher = (
	request: Except<StudioCliLaunchRequest, "studioPath">,
) => StudioCliProcess;
