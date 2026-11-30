/** How often a run raised `NotEmulated` for each member, by `Class.Member`. */
export type GapTally = Record<string, number>;

/** Every attribution a run set with its gaps, keyed by DataModel path. */
export interface GapRecord {
	/** Gaps raised inside each attributed test file or test. */
	attributed: Array<AttributedGaps>;
	/** Gaps raised outside every test file. */
	unattributed: GapTally;
}

/** The gaps of one test, or of one test file outside its tests. */
type AttributedGaps =
	| {
			/** DataModel path of the test file. */
			file: string;
			/** Gaps raised inside the attribution. */
			gaps: GapTally;
			/** 1-based position of the test in its file. */
			position: number;
			/** Full name of the test. */
			test: string;
	  }
	| {
			/** DataModel path of the test file. */
			file: string;
			/** Gaps raised inside the attribution. */
			gaps: GapTally;
			/** Absent: the gaps belong to the file. */
			position?: undefined;
			/** Absent: the gaps belong to the file. */
			test?: undefined;
	  };
