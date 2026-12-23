import fs from "node:fs";
import os from "node:os";
import process from "node:process";
import { onTestFinished } from "vitest";

import { bindFixtureLoader, type LoadFixtures } from "./file-system/fixtures.ts";
import {
	bindContextTemporaryDirectory,
	bindTemporaryDirectory,
	type ContextTemporaryDirectory,
	type CreateTemporaryDirectory,
} from "./file-system/temporary-directory.ts";
import { bindProcessProbe } from "./process/process-probe.ts";

export type { LoadFixtures } from "./file-system/fixtures.ts";
export type {
	ContextTemporaryDirectory,
	CreateTemporaryDirectory,
} from "./file-system/temporary-directory.ts";
export { isolatedGitEnvironment } from "./git-environment.ts";

/**
 * Loads a checked-in fixture folder into a fresh memory volume, so an
 * integration test reads its fixtures without touching the real disk.
 */
export const loadFixtures: LoadFixtures = bindFixtureLoader(fs);

/** Reports whether a signal zero probe of the PID succeeds. */
export const isProcessRunning: (pid: number) => boolean = bindProcessProbe(
	process.kill.bind(process),
);

/**
 * Creates a real directory under the OS temporary directory, writes `files`
 * into it, and removes it when the current test finishes. For contract and
 * end-to-end tests only.
 */
export const createTemporaryDirectory: CreateTemporaryDirectory = bindTemporaryDirectory({
	fileSystem: fs,
	onTestFinished,
	root: os.tmpdir(),
});

/**
 * Creates a real directory under the OS temporary directory and removes it
 * when the test that owns the given `onTestFinished` finishes. Concurrent
 * tests take the hook from their own test context.
 */
export const createTestTemporaryDirectory: ContextTemporaryDirectory =
	bindContextTemporaryDirectory({
		fileSystem: fs,
		removeAsync: fs.promises.rm,
		root: os.tmpdir(),
	});
