export const RunnerErrorCode = {
	InfiniteYield: "infinite-yield",
	JestNotFound: "jest-not-found",
	JestPathUnresolved: "jest-path-unresolved",
	NoProjects: "no-projects",
	ServiceNotFound: "service-not-found",
	Timeout: "timeout",
} as const;

export type RunnerErrorCode = (typeof RunnerErrorCode)[keyof typeof RunnerErrorCode];

export const RunnerPhase = {
	ResolveJest: "resolveJest",
	ResolveProjects: "resolveProjects",
	Run: "run",
	Staging: "staging",
} as const;

export type RunnerPhase = (typeof RunnerPhase)[keyof typeof RunnerPhase];

export const RUNNER_TIMEOUT_FORMAT =
	"Timed out after %gs, aborting tests. Raise test.projectTimeout";

export const RunnerAbandon = {
	Timeout: "timeout",
} as const;

export type RunnerAbandon = (typeof RunnerAbandon)[keyof typeof RunnerAbandon];
