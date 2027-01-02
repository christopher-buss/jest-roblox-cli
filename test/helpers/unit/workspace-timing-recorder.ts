import { vi } from "vitest";

import type { TimingCollector } from "#src/timing/orchestration-collector.ts";

export interface TimingRecorder {
	collector: TimingCollector;
	paths: Array<string>;
}

export function recordingTimingCollector(): TimingRecorder {
	const paths: Array<string> = [];
	const runners = phaseRunners(paths);

	const collector = {
		...runners,
		enabled: true,
		flushTimingReport: vi.fn<TimingCollector["flushTimingReport"]>(),
		profile: (name, func) => runners.profileTimed(name, func).value,
		profileAsync: async (name, func) => {
			const timed = await runners.profileTimedAsync(name, func);
			return timed.value;
		},
	} satisfies TimingCollector;

	return { collector, paths };
}

function phaseRunners(
	paths: Array<string>,
): Pick<TimingCollector, "profileTimed" | "profileTimedAsync" | "record"> {
	const stack: Array<string> = [];

	function open(name: string): void {
		stack.push(name);
		paths.push(stack.join(" > "));
	}

	return {
		profileTimed: (name, func) => {
			open(name);
			try {
				return { elapsedMs: 0, value: func() };
			} finally {
				stack.pop();
			}
		},
		profileTimedAsync: async (name, func) => {
			open(name);
			try {
				return { elapsedMs: 0, value: await func() };
			} finally {
				stack.pop();
			}
		},
		record: (name) => {
			paths.push([...stack, name].join(" > "));
		},
	};
}
