import type { OutputSettings, RunCoverage } from "./run-result-types.ts";

export type OutputSource = Partial<Pick<OutputSettings, "formatters">> &
	Pick<
		OutputSettings,
		| "color"
		| "gameOutput"
		| "outputFile"
		| "showLuau"
		| "silent"
		| "slowTestThreshold"
		| "verbose"
	>;

export type OutputRunFacts = Pick<
	OutputSettings,
	"perUnitGameOutput" | "perUnitOutputFile" | "rootDir"
> & {
	coverage: RunCoverage | undefined;
};

export function toOutputSettings(source: OutputSource, run: OutputRunFacts): OutputSettings {
	return {
		collectCoverage: run.coverage !== undefined,
		color: source.color,
		formatters: source.formatters,
		gameOutput: source.gameOutput,
		outputFile: source.outputFile,
		perUnitGameOutput: run.perUnitGameOutput,
		perUnitOutputFile: run.perUnitOutputFile,
		rootDir: run.rootDir,
		showLuau: source.showLuau,
		silent: source.silent,
		slowTestThreshold: source.slowTestThreshold,
		verbose: source.verbose,
	};
}
