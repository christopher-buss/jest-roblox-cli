import type { ChildProcessRunner } from "../../../utils/child-process.ts";
import type { FileSystem } from "../../../utils/file-system.ts";

export interface StudioCliProcess {
	kill: () => Promise<void> | void;
	killOnLockRelease: (graceCapMs: number) => void;
	onError: (listener: (error: Error) => void) => void;
	onExit: (listener: () => void) => void;
	onStudioExit?: ((listener: () => void) => void) | undefined;
}

export interface StudioCliLaunchRequest {
	args: Array<string>;
	childProcess: ChildProcessRunner;
	environment: NodeJS.ProcessEnv;
	fileSystem: FileSystem;
	headed: boolean;
	hiddenDesktop: boolean;
	placeFile: string;
	platform: NodeJS.Platform;
	studioPath: string;
}

export type StudioCliLauncher = (request: StudioCliLaunchRequest) => StudioCliProcess;
