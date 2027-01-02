import type { ResolvedConfig } from "../config/resolved/resolved-config.ts";
import type { FormatOptions } from "./shared.ts";

export type ConfigFormatOptions = Pick<
	FormatOptions,
	| "collectCoverage"
	| "color"
	| "rootDir"
	| "showLuau"
	| "slowTestThreshold"
	| "verbose"
	| "version"
>;

export function toFormatOptions(
	config: Pick<
		ResolvedConfig,
		"collectCoverage" | "color" | "rootDir" | "showLuau" | "slowTestThreshold" | "verbose"
	>,
	version: string,
): ConfigFormatOptions {
	return {
		collectCoverage: config.collectCoverage,
		color: config.color,
		rootDir: config.rootDir,
		showLuau: config.showLuau,
		slowTestThreshold: config.slowTestThreshold,
		verbose: config.verbose,
		version,
	};
}
