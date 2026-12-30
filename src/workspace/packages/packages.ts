import assert from "node:assert/strict";
import process from "node:process";

import type { WorkspaceConfig } from "../../config/config-types.ts";
import type { CliOptions } from "../../config/resolved/resolved-config.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import type { ChildProcessRunner } from "../../process/child-process.ts";
import { discoverWorkspaceRoot } from "../enumeration/workspace-root.ts";
import { resolveWorkspacePackages } from "../validation.ts";
import type { PackageInfo } from "./resolver.ts";

export type ResolvedPackages =
	| {
			kind: "error";
			message: string;
	  }
	| {
			kind: "none-affected";
	  }
	| {
			kind: "selected";
			packageInfos: Array<PackageInfo>;
			workspaceRoot: string;
	  };

interface EnumerationRoot {
	exclude?: Array<string> | undefined;
	patterns?: Array<string> | undefined;
	workspaceRoot: string;
}

export function resolvePackages({
	cli,
	dependencies: { childProcess, fileSystem, platform },
	workspace,
}: {
	cli: CliOptions;
	dependencies: {
		childProcess: ChildProcessRunner;
		fileSystem: FileSystem;
		platform: NodeJS.Platform;
	};
	workspace: undefined | WorkspaceConfig;
}): ResolvedPackages {
	const { exclude, patterns, workspaceRoot } = resolveEnumerationRoot(fileSystem, workspace);
	const packageInfos = resolveWorkspacePackages({
		childProcess,
		cli,
		exclude,
		fileSystem,
		patterns,
		platform,
		workspaceRoot,
	});

	if (packageInfos.length === 0) {
		return cli.affectedSince !== undefined
			? { kind: "none-affected" }
			: { kind: "error", message: emptyWorkspaceMessage(patterns) };
	}

	return { kind: "selected", packageInfos, workspaceRoot };
}

function resolveEnumerationRoot(
	fileSystem: FileSystem,
	workspace?: WorkspaceConfig,
): EnumerationRoot {
	if (workspace?.packages !== undefined) {
		assert(workspace.root !== undefined);
		return {
			exclude: workspace.exclude,
			patterns: workspace.packages,
			workspaceRoot: workspace.root,
		};
	}

	return {
		exclude: workspace?.exclude,
		workspaceRoot: discoverWorkspaceRoot(process.cwd(), fileSystem),
	};
}

function emptyWorkspaceMessage(patterns: Array<string> | undefined): string {
	const source =
		patterns === undefined
			? "Widen pnpm-workspace.yaml, or declare `workspace.packages` in your jest config"
			: "Widen `workspace.packages`";
	return (
		"Error: no packages with a jest.config.* to run in this workspace.\n" +
		`${source}, and check workspace.exclude.\n`
	);
}
