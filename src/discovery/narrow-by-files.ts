import type { ResolvedConfig } from "../config/resolved/resolved-config.ts";
import { toInstanceStem } from "../tsconfig/tsconfig-mappings.ts";
import type { InstancePathResolver } from "./instance-path.ts";

const REGEX_METACHARACTERS = /[.*+?^${}()|[\]\\]/g;

export interface LuauRunNarrowing {
	config: ResolvedConfig;
	filterActive: boolean;
	runtimeFiles: ReadonlyArray<string>;
	toInstancePath: InstancePathResolver;
}

interface FileNarrowing {
	config: ResolvedConfig;
	files: ReadonlyArray<string>;
	toInstancePath: InstancePathResolver;
}

export function narrowForLuauRun({
	config,
	filterActive,
	runtimeFiles,
	toInstancePath,
}: LuauRunNarrowing): ResolvedConfig {
	if (!filterActive) {
		return config;
	}

	return narrowConfigByFiles({
		config: { ...config, testPathPattern: undefined },
		files: runtimeFiles,
		toInstancePath,
	});
}

export function exactTestPathPattern(paths: ReadonlyArray<string>): string {
	return `^(${paths.map(escapeRegex).join("|")})$`;
}

function escapeRegex(value: string): string {
	return value.replace(REGEX_METACHARACTERS, "\\$&");
}

function toBasenamePattern(file: string): string {
	const stem = toInstanceStem(file.replaceAll("\\", "/"));
	return escapeRegex(stem.substring(stem.lastIndexOf("/") + 1));
}

function narrowConfigByFiles({ config, files, toInstancePath }: FileNarrowing): ResolvedConfig {
	if (files.length === 0) {
		return config;
	}

	// The Luau RegExp engine matches only the first branch of a top-level `|`;
	// one wrapping group `(a|b)` works around it.
	const fileBranches = [
		...new Set(
			files.map((file) => {
				const subPath = toInstancePath(file);
				return subPath === undefined ? toBasenamePattern(file) : escapeRegex(subPath);
			}),
		),
	];
	return { ...config, testPathPattern: `(${fileBranches.join("|")})` };
}
