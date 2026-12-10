import process from "node:process";
import { assert, describe, it, vi } from "vitest";

import { watchStudioInterrupt } from "./interrupt.ts";

describe(watchStudioInterrupt, () => {
	it.for([
		{ code: 129, signal: "SIGHUP" },
		{ code: 130, signal: "SIGINT" },
		{ code: 143, signal: "SIGTERM" },
	] as const)(
		"should record $signal and remove its listener on cleanup",
		({ code, signal }, { expect, onTestFinished }) => {
			expect.assertions(3);

			const before = process.listeners(signal);
			const priorExitCode = process.exitCode;
			const onInterrupt = vi.fn<(signal: string) => void>();
			const stop = watchStudioInterrupt(onInterrupt);
			onTestFinished(() => {
				stop();
				process.exitCode = priorExitCode;
			});
			const listener = process.listeners(signal).find((entry) => !before.includes(entry));
			assert(listener !== undefined);
			listener(signal);
			stop();

			expect(onInterrupt).toHaveBeenCalledExactlyOnceWith(signal);
			expect(process.exitCode).toBe(code);
			expect(process.listeners(signal)).toStrictEqual(before);
		},
	);
});
