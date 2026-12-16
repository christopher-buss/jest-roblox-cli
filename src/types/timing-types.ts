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
