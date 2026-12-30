/** The `runner*` argv keys our Luau runner reads and strips before Jest. */
export interface RunnerArgv {
	/**
	 * Fail a test or hook body that takes longer than this many milliseconds.
	 */
	runnerBodyTimeoutMs?: number;
	/** `false` leaves game output capture to the caller. */
	runnerCaptureGameOutput?: boolean;
	/** Collect coverage hits. */
	runnerCoverage?: boolean;
	/** Index of the job in the CLI's request, echoed on its envelope entry. */
	runnerJobIndex?: number;
	/** Attribute coverage hits to each test. */
	runnerPerTestCoverage?: boolean;
	/** Abandon the run after this many milliseconds. */
	runnerTimeoutMs?: number;
	/** Report the runner's phase timings. */
	runnerTiming?: boolean;
}

const RUNNER_KEY_SET = {
	runnerBodyTimeoutMs: true,
	runnerCaptureGameOutput: true,
	runnerCoverage: true,
	runnerJobIndex: true,
	runnerPerTestCoverage: true,
	runnerTimeoutMs: true,
	runnerTiming: true,
} satisfies Record<keyof RunnerArgv, true>;

export const RUNNER_KEYS: ReadonlyArray<string> = Object.keys(RUNNER_KEY_SET).sort();

export const TOTAL_PHASE = "total";

export const JEST_FEATURE_PROBES: Readonly<Record<string, number>> = {
	// https://github.com/Roblox/jest-roblox/blob/master/src/jest-runtime/src/resolveInstancePath.lua
	"ScriptService.ResolveModulePath": 1,
};
