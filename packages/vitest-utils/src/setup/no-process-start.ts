import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

const STARTERS = [
	"exec",
	"execFile",
	"execFileSync",
	"execSync",
	"fork",
	"spawn",
	"spawnSync",
] as const;

/** Replaces every `node:child_process` starter with one that throws. */
export function blockProcessStarts(): void {
	for (const name of STARTERS) {
		Object.defineProperty(childProcess, name, {
			configurable: true,
			value: () => {
				throw new Error(
					`Tests in this project may not start a process (${name}). Pass a fake adapter or move the test to test/e2e/.`,
				);
			},
			writable: true,
		});
	}

	syncBuiltinESMExports();
}

blockProcessStarts();
