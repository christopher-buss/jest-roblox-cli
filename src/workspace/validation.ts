import type { CliOptions } from "../config/resolved/resolved-config.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import type { ChildProcessRunner } from "../process/child-process.ts";
import { getAffectedPackages } from "./enumeration/affected.ts";
import {
	enumerateWorkspacePackages,
	type EnumerationOptions,
	excludePackages,
	type PackageInfo,
	resolvePackages,
} from "./packages/resolver.ts";

interface WorkspacePackageSelection extends EnumerationOptions {
	childProcess: ChildProcessRunner;
	fileSystem: FileSystem;
	platform: NodeJS.Platform;
}

interface WorkspaceValidationOk {
	ok: true;
}

interface WorkspaceValidationError {
	exitCode: 2;
	message: string;
	ok: false;
}

type WorkspaceValidationResult = WorkspaceValidationError | WorkspaceValidationOk;

const WORKSPACE_ONLY_FLAGS: ReadonlyArray<{
	isPresent: (cli: CliOptions) => boolean;
	name: string;
}> = [
	{ name: "--affected-since", isPresent: (cli) => cli.affectedSince !== undefined },
	{ name: "--packages", isPresent: (cli) => cli.packages !== undefined },
	{ name: "--bail", isPresent: (cli) => cli.bail === true },
];

export interface WorkspacePackagesOptions extends WorkspacePackageSelection {
	cli: CliOptions;
	workspaceRoot: string;
}

export function refuseWorkspaceOnlyFlags(cli: CliOptions): string | undefined {
	if (cli.workspace === true) {
		return undefined;
	}

	const present = WORKSPACE_ONLY_FLAGS.find((flag) => flag.isPresent(cli));
	return present === undefined ? undefined : `Error: ${present.name} requires --workspace.\n`;
}

export function validateBasicWorkspaceFlags(cli: CliOptions): WorkspaceValidationResult {
	if (cli.packages !== undefined && cli.affectedSince !== undefined) {
		return {
			exitCode: 2,
			message: "Error: --packages and --affected-since are mutually exclusive.\n",
			ok: false,
		};
	}

	if (cli.packages !== undefined && !hasNonEmptyPackages(cli.packages)) {
		return { exitCode: 2, message: "Error: --packages names no packages.\n", ok: false };
	}

	return { ok: true };
}

export function resolveWorkspacePackages({
	childProcess,
	cli,
	exclude,
	fileSystem,
	patterns,
	platform,
	workspaceRoot,
}: WorkspacePackagesOptions): Array<PackageInfo> {
	if (cli.affectedSince !== undefined) {
		return excludePackages({
			exclude,
			packages: getAffectedPackages({
				childProcess,
				fileSystem,
				platform,
				ref: cli.affectedSince,
				workspaceRoot,
			}),
			workspaceRoot,
		});
	}

	if (cli.packages === undefined) {
		return enumerateWorkspacePackages(workspaceRoot, { exclude, fileSystem, patterns });
	}

	return resolvePackages({
		fileSystem,
		names: splitPackageNames(cli.packages),
		patterns,
		workspaceRoot,
	});
}

function splitPackageNames(packages: string): Array<string> {
	return packages
		.split(",")
		.map((name) => name.trim())
		.filter((name) => name.length > 0);
}

function hasNonEmptyPackages(packages: string): boolean {
	return splitPackageNames(packages).length > 0;
}
