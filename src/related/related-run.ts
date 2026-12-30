import type { RojoTreeNode } from "@isentinel/rojo-utils";

import * as path from "node:path";

import { requireRojoProject } from "../config/projects/rojo-project.ts";
import type { ResolvedConfig } from "../config/resolved/resolved-config.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import { collectRojoMounts } from "../shadow/roots/root-reachability.ts";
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
