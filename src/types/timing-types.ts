/** A file's boundaries on the shared batch host clock. */
export interface FileInterval {
	/** Clock reading when the file finished, in milliseconds. */
	endMs: number;
	/** Clock reading when the file started, in milliseconds. */
	startMs: number;
}

/** Measurements of one work item, in milliseconds. */
export interface WorkItemTiming {
	/**
	 * Complete file intervals for this work item, when the shared clock was
	 * available.
	 */
	fileIntervals?: ReadonlyArray<FileInterval> | undefined;
	/** Time spent running files, measured on the host. */
	filesMs?: number | undefined;
	/** Time Jest spent in setup. */
	setupMs?: number | undefined;
	/** Time Jest spent running tests. */
	testsMs: number;
}

/** Phase durations of one run, in milliseconds. */
export interface TimingResult {
	/** Time spent processing coverage. */
	coverageMs?: number | undefined;
	/** Time the backend spent in execution. */
	executionMs: number;
	/** Work items measured separately before their results were merged. */
	items?: ReadonlyArray<WorkItemTiming> | undefined;
	/** Time Jest spent in setup before the tests ran. */
	setupMs?: number | undefined;
	/** Maximum number of work items the backend could run concurrently. */
	slots?: number | undefined;
	/**
	 * The run's `PreDispatchTiming.stagingMs`, already folded into `totalMs`.
	 */
	stagingMs?: number | undefined;
	/** When the run started, as epoch milliseconds. */
	startTime: number;
	/** Time Jest spent running the tests. */
	testsMs: number;
	/** Wall time of the whole run. */
	totalMs: number;
	/** Time spent uploading the place. */
	uploadMs?: number | undefined;
}

/**
 * A run's phases as the console `Duration` line prints them, in whole
 * milliseconds. A phase key is present exactly when the line prints that
 * phase, and keys follow the line's order.
 */
export interface TimingBreakdown {
	/** Time in the CLI outside every other phase. */
	cliMs: number;
	/** Time processing coverage. */
	coverageMs?: number;
	/** Time outside the measured tests in the execution window. */
	environmentMs?: number;
	/** Time host-measured test files ran; replaces `testsMs`. */
	filesMs?: number;
	/** Time Jest spent in setup. */
	setupMs?: number;
	/** Time building stubs and the place. */
	stagingMs?: number;
	/** When the run started, as epoch milliseconds. */
	startTime: number;
	/**
	 * Time outside the host-measured files in the execution window; replaces
	 * `environmentMs`.
	 */
	startupMs?: number;
	/** Time Jest spent running the tests. */
	testsMs?: number;
	/** Wall time of the whole run. */
	totalMs: number;
	/** Time uploading the place. */
	uploadMs?: number;
}
