import type { BackendName, CoverageReporter } from "../../config-types.ts";

const BACKEND_NAMES = {
	"auto": true,
	"open-cloud": true,
	"r-engine": true,
	"studio": true,
	"studio-cli": true,
	"studio-mcp": true,
} satisfies Record<BackendName, true>;

export const BACKENDS: ReadonlyArray<BackendName> =
	Object.keys(BACKEND_NAMES).filter(isValidBackend);

export function isValidBackend(value: string): value is BackendName {
	return Object.hasOwn(BACKEND_NAMES, value);
}

export const COVERAGE_REPORTERS: ReadonlyArray<CoverageReporter> = [
	"clover",
	"cobertura",
	"html",
	"html-spa",
	"json",
	"json-summary",
	"lcov",
	"lcovonly",
	"none",
	"teamcity",
	"text",
	"text-lcov",
	"text-summary",
];

const VALID_COVERAGE_REPORTERS: ReadonlySet<string> = new Set<CoverageReporter>(COVERAGE_REPORTERS);

export function isCoverageReporter(value: string): value is CoverageReporter {
	return VALID_COVERAGE_REPORTERS.has(value);
}
