import type { FileSystem } from "../file-system/file-system.ts";
import { formatBytes } from "../terminal/bytes.ts";
import { plural } from "../terminal/plural.ts";

/** The stages a run announces while it works. */
export type StageId = "boot" | "build" | "instrument" | "tests" | "upload";

export const STAGE_IDS: ReadonlyArray<StageId> = ["instrument", "build", "upload", "boot", "tests"];

export const LAST_STAGE: StageId = "tests";

export const STAGE_LABELS: Record<StageId, string> = {
	boot: "boot probe",
	build: "build place",
	instrument: "instrument",
	tests: "run tests",
	upload: "upload",
};

export function describeProjectCount(projectCount: number): string {
	return `${projectCount.toString()} ${plural(projectCount, "project")}`;
}

export function describePlaceFile(
	placeFilePath: string,
	fileSystem: FileSystem,
): string | undefined {
	try {
		const stats = fileSystem.statSync(placeFilePath, { throwIfNoEntry: false });
		return stats === undefined ? undefined : formatBytes(stats.size);
	} catch {
		return undefined;
	}
}
