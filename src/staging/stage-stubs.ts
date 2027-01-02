import * as path from "node:path";
import process from "node:process";

import type { ResolvedProjectConfig } from "../config/projects/projects.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import { WORK_DIRECTORY } from "../file-system/work-directory.ts";
import type { TimingCollector } from "../timing/orchestration-collector.ts";
import { cleanLeftoverStubs, generateProjectStubs } from "./stubs/stubs.ts";

export interface StubPackage {
	cacheRoot: string;
	label?: string | undefined;
	projects: Array<ResolvedProjectConfig>;
	rootDirectory: string;
}

export function stubCacheRoot(rootDirectory: string): string {
	return path.resolve(rootDirectory, WORK_DIRECTORY, "cache");
}

export function stageProjectStubs({
	fileSystem,
	packages,
	timing,
}: {
	fileSystem: FileSystem;
	packages: Array<StubPackage>;
	timing: TimingCollector;
}): number {
	const { elapsedMs: cleanMs, value: cleaned } = timing.profileTimed("cleanLeftoverStubs", () => {
		return packages.map((entry) => {
			return {
				label: entry.label,
				paths: cleanLeftoverStubs({
					fileSystem,
					projects: entry.projects,
					rootDirectory: entry.rootDirectory,
				}),
			};
		});
	});
	for (const { label, paths } of cleaned) {
		reportCleanedStubs(paths, label);
	}

	const { elapsedMs: generateMs } = timing.profileTimed("generateProjectStubs", () => {
		for (const entry of packages) {
			generateProjectStubs({
				fileSystem,
				outputRoot: entry.cacheRoot,
				projects: entry.projects,
				rootDirectory: entry.rootDirectory,
			});
		}
	});

	return cleanMs + generateMs;
}

function reportCleanedStubs(cleaned: Array<string>, label: string | undefined): void {
	if (cleaned.length === 0) {
		return;
	}

	const source = label === undefined ? "" : ` from ${label}`;
	process.stderr.write(
		`jest-roblox: cleaned ${String(cleaned.length)} leftover stub(s)${source}:\n${cleaned
			.map((stubPath) => `  ${stubPath}\n`)
			.join("")}`,
	);
}
