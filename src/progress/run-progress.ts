import type { StageId } from "./stages.ts";

/** The sink every stage announcement of a run goes through. */
export interface RunProgress {
	/** Opens a stage; the returned closer completes it. */
	begin: (id: StageId, detail?: string) => (detail?: string) => void;
	/** Attaches a detail to a stage already open. */
	describe: (id: StageId, detail: string | undefined) => void;
	/** Settles the block: stops the animation, marks whatever is still open. */
	finish: () => void;
	/** Runs `write` with the block cleared; all mid-run stdout goes here. */
	interleave: (write: () => void) => void;
	/** Notes an active stage or records an already-completed stage. */
	note: (id: StageId, detail: string) => void;
	/** Lets output through; call only after the run header is out. */
	reveal: (options: {
		/** Whether the block may use ANSI color. */
		color: boolean;
	}) => void;
}

function noOp(): void {
	// Disabled progress uses inert callbacks.
}

export const NOOP_RUN_PROGRESS: RunProgress = {
	begin: () => noOp,
	describe: noOp,
	finish: noOp,
	interleave: (write) => {
		write();
	},
	note: noOp,
	reveal: noOp,
};
