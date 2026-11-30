import type { RojoTreeNode } from "@isentinel/rojo-utils";

import * as path from "node:path";

import type { ResolvedConfig } from "../config/resolved-config.ts";
import { requireRojoProject } from "../config/rojo-project.ts";
import { collectRojoMounts } from "../shadow/root-reachability.ts";
import type { FileSystem } from "../utils/file-system.ts";
import type { ChangeScope } from "./change-scope.ts";
import { resolveChangeScope } from "./change-scope.ts";
import type { PartialRun, PartialRunInput } from "./partial-run.ts";
import { resolvePartialRun } from "./partial-run.ts";

export type RelatedRun = PartialRun & {
	scope: ChangeScope;
};

export interface RelatedRunInput extends Pick<PartialRunInput, "cli" | "seams" | "timing"> {
	fileSystem: FileSystem;
	readRojoTree: () => RojoTreeNode | undefined;
	rootConfig: ResolvedConfig;
}

export function resolveRelatedRun({
	fileSystem,
	readRojoTree,
	rootConfig,
	...run
}: RelatedRunInput): RelatedRun | undefined {
	const partialRun = resolvePartialRun({ ...run, rootDirectory: rootConfig.rootDir });
	if (partialRun === undefined) {
		return undefined;
	}

	const rojoTree = readRojoTree();
	return {
		...partialRun,
		scope: resolveChangeScope({
			fileSystem,
			forceRerunTriggers: rootConfig.forceRerunTriggers,
			projectRoot: rootConfig.rootDir,
			rojoRoots:
				rojoTree === undefined
					? []
					: collectRojoMounts(
							rojoTree,
							path.dirname(
								path.resolve(rootConfig.rootDir, requireRojoProject(rootConfig)),
							),
						),
		}),
	};
}
