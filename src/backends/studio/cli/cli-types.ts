import type { Except } from "type-fest";

import type { FileSystem } from "../../../file-system/file-system.ts";
import type { ChildProcessRunner } from "../../../process/child-process.ts";

/** A started Studio that the caller can stop and watch. */
export interface StudioCliProcess {
	/** Stops Studio now. */
	kill: () => Promise<void> | void;
	/** Stops Studio when it frees its place lock or `graceCapMs` runs out. */
	killOnLockRelease: (graceCapMs: number) => void;
	/**
	 * Tells how far the launch came, if the launch can tell. The text must
	 * change only when the launch makes progress, because each change restarts
	 * the boot timeout.
	 */
	launchStep?: (() => string) | undefined;
	/** Calls back when the launch fails or its host connection is lost. */
	onError: (listener: (error: Error) => void) => void;
	/** Calls back when the launch ends, after any updated Studio exits. */
	onExit: (listener: () => void) => void;
	/** Calls back once when the first Studio exits, if the launch can tell. */
	onStudioExit?: ((listener: () => void) => void) | undefined;
	/** The folder with this Studio's logs, when it is not the local default. */
	studioLogDirectory?: string | undefined;
	/**
	 * Tells how far the updated Studio came after the first Studio exits, if
	 * the launch can tell. It gives `undefined` while the installer runs.
	 */
	updateStep?: (() => string | undefined) | undefined;
}

/** What a launcher needs to start one Studio. */
export interface StudioCliLaunchRequest {
	/** Command-line arguments for Studio. */
	args: Array<string>;
	/** Starts Studio and its helper processes. */
	childProcess: ChildProcessRunner;
	/** Environment variables for Studio. */
	environment: NodeJS.ProcessEnv;
	/** Reads and clears the place lock. */
	fileSystem: FileSystem;
	/** Shows the Studio window. */
	headed: boolean;
	/** Keeps Studio off the desktop, on Windows and macOS. */
	hiddenDesktop: boolean;
	/** The run's output file; Studio writes it only if `args` names it. */
	outputFile: string;
	/** The run's place; Studio opens it only if `args` names it. */
	placeFile: string;
	/** The platform Studio starts on. */
	platform: NodeJS.Platform;
	/** The run's Luau script; Studio runs it only if `args` names it. */
	runScriptFile: string;
	/** The Studio executable. */
	studioPath: string;
	/** Prints each line about stopping Studio on Windows; stderr by default. */
	writeLine?: ((line: string) => void) | undefined;
}

/** Starts Studio and returns the process to stop and watch. */
export type StudioCliLauncher = (request: StudioCliLaunchRequest) => StudioCliProcess;

export type StudioRunLauncher = (
	request: Except<StudioCliLaunchRequest, "studioPath">,
) => StudioCliProcess;
