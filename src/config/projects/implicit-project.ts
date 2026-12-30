import type { Mount, RojoTreeNode } from "@isentinel/rojo-utils";
import { findInTree } from "@isentinel/rojo-utils";

import * as path from "node:path";

import type { FileSystem } from "../../file-system/file-system.ts";
import type { PosixRoot } from "../../paths/normalize-windows-path.ts";
import { resolveLuauRoots } from "../../shadow/roots/luau-roots.ts";
import { stripTsExtension } from "../../test-files/extensions.ts";
import { isTypeTestFile } from "../../test-files/test-file-kind.ts";
import type { TsconfigReader } from "../../tsconfig/tsconfig-mappings.ts";
import { ConfigError } from "../errors.ts";
import type { TypecheckConfig } from "../resolved/resolve-typecheck-config.ts";
import type { ResolvedConfig } from "../resolved/resolved-config.ts";
import { dedupeMounts } from "./mounts.ts";
import type { ResolvedProjectConfig } from "./projects.ts";

export interface BuildImplicitProjectOptions extends ImplicitProjectSeams {
	config: ResolvedConfig;
	rojoTree: RojoTreeNode | undefined;
}

interface ImplicitProjectSeams {
	fileSystem: FileSystem;
	tsconfigReader: TsconfigReader;
}

export function buildImplicitProject({
	config,
	rojoTree,
	...seams
}: BuildImplicitProjectOptions): ResolvedProjectConfig {
	const mounts =
		rojoTree === undefined
			? []
			: deriveProjectMounts(resolveLuauRoots({ ...seams, config }), rojoTree);
	if (rojoTree !== undefined && mounts.length === 0) {
		throw new ConfigError(
			"No test projects could be derived: none of the resolved luauRoots map to a $path mount in your Rojo project.",
			'Set "projects" in your test config (e.g. ["packages/shared"], a folder with jest.config.luau), or point "luauRoots" at a compiled-output directory your Rojo project mounts.',
		);
	}

	const runtimeGlobs = config.testMatch.filter((glob) => !isTypeTestFile(glob));

	const singleMount = mounts.length === 1 ? mounts[0] : undefined;
	const displayColor =
		typeof config.displayName === "string" ? undefined : config.displayName?.color;
	return {
		config,
		displayColor,
		displayName: resolveDisplayName(config),
		exclude: config.exclude ?? [],
		include: runtimeGlobs,
		outDir: singleMount?.fsPath,
		projects: mounts.map((mount) => mount.dataModelPath),
		rojoMounts: mounts,
		testMatch: [...new Set(runtimeGlobs.map(toTestMatchPattern))],
		typecheck: resolveImplicitTypecheck(config),
	};
}

function deriveProjectMounts(
	luauRoots: ReadonlyArray<PosixRoot>,
	rojoTree: RojoTreeNode,
): Array<Mount> {
	const mounts = luauRoots.flatMap((fsPath) => {
		const dataModelPath = findInTree({
			currentDataModelPath: "",
			node: rojoTree,
			targetPath: fsPath,
		});
		return dataModelPath !== undefined ? [{ dataModelPath, fsPath }] : [];
	});

	return dedupeMounts(mounts);
}

function resolveImplicitTypecheck(config: ResolvedConfig): TypecheckConfig | undefined {
	const include = config.typecheck?.include ?? config.testMatch.filter(isTypeTestFile);
	if (include.length === 0) {
		return config.typecheck;
	}

	return { ...config.typecheck, include };
}

function toTestMatchPattern(glob: string): string {
	const stripped = stripTsExtension(glob);
	return stripped.includes("/") ? stripped : `**/${stripped}`;
}

function resolveDisplayName({ displayName, rootDir }: ResolvedConfig): string {
	const name = typeof displayName === "string" ? displayName : displayName?.name;
	return name !== undefined && name !== "" ? name : path.basename(path.normalize(rootDir));
}
