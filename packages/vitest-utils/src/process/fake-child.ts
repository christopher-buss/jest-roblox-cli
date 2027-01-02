import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

/** A child process stand-in with real streams and a recorded `kill`. */
export interface FakeChild extends EventEmitter {
	/**
	 * Records the signal and reports success.
	 *
	 * @param signal - The signal the caller sent, if any.
	 * @returns Always `true`.
	 */
	readonly kill: (signal?: NodeJS.Signals | number) => boolean;
	/** Every signal `kill` received, in order. */
	readonly kills: Array<NodeJS.Signals | number | undefined>;
	/** The process id. */
	readonly pid: number;
	/** The child's standard error. */
	readonly stderr: PassThrough;
	/** The child's standard input. */
	readonly stdin: PassThrough;
	/** The child's standard output. */
	readonly stdout: PassThrough;
}

/** Options for {@link createFakeChild}. */
export interface FakeChildOptions {
	/** Whether `kill` emits `close`, with a `null` code, a microtask later. */
	readonly closeOnKill?: boolean;
	/** The process id; 42 when omitted. */
	readonly pid?: number;
}

const DEFAULT_PID = 42;

/**
 * Creates a child process stand-in for code that spawns through an adapter.
 *
 * @param options - The process id, and whether a kill closes the child.
 * @returns A child with empty streams and no recorded kills.
 */
export function createFakeChild({
	closeOnKill = false,
	pid = DEFAULT_PID,
}: FakeChildOptions = {}): FakeChild {
	const kills: Array<NodeJS.Signals | number | undefined> = [];
	const child: FakeChild = Object.assign(new EventEmitter(), {
		kill: (signal?: NodeJS.Signals | number) => {
			kills.push(signal);
			if (closeOnKill) {
				queueMicrotask(() => {
					child.emit("close", null);
				});
			}

			return true;
		},
		kills,
		pid,
		stderr: new PassThrough(),
		stdin: new PassThrough(),
		stdout: new PassThrough(),
	});
	return child;
}
