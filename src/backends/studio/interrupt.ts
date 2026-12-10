import { constants } from "node:os";
import process from "node:process";

type StudioInterrupt = "SIGHUP" | "SIGINT" | "SIGTERM";

const INTERRUPTS: ReadonlyArray<StudioInterrupt> = ["SIGHUP", "SIGINT", "SIGTERM"];

export function watchStudioInterrupt(onInterrupt: (signal: StudioInterrupt) => void): () => void {
	function interrupt(signal: StudioInterrupt): void {
		process.exitCode = 128 + constants.signals[signal];
		onInterrupt(signal);
	}

	for (const signal of INTERRUPTS) {
		process.on(signal, interrupt);
	}

	return () => {
		for (const signal of INTERRUPTS) {
			process.removeListener(signal, interrupt);
		}
	};
}
