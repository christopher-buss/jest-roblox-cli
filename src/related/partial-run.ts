import * as path from "node:path";

import type { CliOptions } from "../config/resolved/resolved-config.ts";
import type { TimingCollector } from "../timing/orchestration-collector.ts";
import type { ChangedFilesOptions } from "./changed-files.ts";
import { readChangedFiles } from "./changed-files.ts";

export type PartialRun =
	| { files: ReadonlyArray<string>; kind: "changed"; since: string }
	| { files: ReadonlyArray<string>; kind: "related" };

export interface PartialRunInput {
	cli: Pick<CliOptions, "changed" | "related">;
	rootDirectory: string;
	seams: { childProcess: ChangedFilesOptions["childProcess"] };
	timing: TimingCollector;
}

export function resolvePartialRun({
	cli,
	rootDirectory,
	seams,
	timing,
}: PartialRunInput): PartialRun | undefined {
	const { changed: since, related } = cli;
	if (since !== undefined) {
		const files = timing.profile("readChangedFiles", () => {
			return readChangedFiles({
				childProcess: seams.childProcess,
				cwd: rootDirectory,
				since,
			});
		});
		return { files, kind: "changed", since };
	}

	return related === undefined
		? undefined
		: { files: related.map((file) => path.resolve(rootDirectory, file)), kind: "related" };
}
