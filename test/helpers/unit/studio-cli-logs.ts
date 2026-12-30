import type { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import * as path from "node:path";
import { type Mock, type TestContext, vi } from "vitest";

import type { ArmExpiry, Headline } from "#src/backends/studio/cli/watch/boot-watch.ts";

export const OUTPUT_FILE = path.resolve("/repo/.jest-roblox/studio-cli/output.log");

export const STUDIO_LOGS = path.resolve("/logs");

export const STUDIO_LOG = {
	directory: STUDIO_LOGS,
	launchedAtMs: 0,
	runScriptFile: "C:/repo/.jest-roblox/studio-cli/bootstrap.server.luau",
};

export const BOOTING_LINE = "x,3,a,6,Info [FLog::Output] booting";

export const LOGIN_LINES = [
	"x,1,a,6,Info [FLog::StudioKeyEvents] login [end][success]",
	"x,2,a,6,Info [FLog::StudioKeyEvents] open place (identifier = game.rbxl) [start]",
	"",
].join("\n");

export const NO_STUDIO_LOG =
	"  Found no log of this Studio, so the cause is not known. Open Roblox Studio to see that it starts and is logged in.";

export const SLOW_MACHINE =
	"  On a slow machine, set JEST_ROBLOX_STUDIO_BOOT_TIMEOUT to allow a slower boot.";

export interface OwnLogWriter {
	append: (text?: string) => void;
	logPath: string;
}

export function useFakeTimeouts(onTestFinished: TestContext["onTestFinished"]): void {
	vi.useFakeTimers({ now: 1_000_000, toFake: ["setTimeout", "clearTimeout", "Date"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}

export function recordExpiries(onExpired: () => void): {
	arm: ArmExpiry;
	expired: Mock<(headline: Headline) => void>;
} {
	const expired = vi.fn<(headline: Headline) => void>();
	return {
		arm: (ms, headline) => {
			return setTimeout(() => {
				onExpired();
				expired(headline);
			}, ms);
		},
		expired,
	};
}

export function ownLogWriter(
	volume: ReturnType<typeof createMemoryFileSystem>["volume"],
	name = "0.751_Studio_A1_last.log",
): OwnLogWriter {
	const logPath = path.join(STUDIO_LOGS, name);
	volume.mkdirSync(STUDIO_LOGS, { recursive: true });
	volume.appendFileSync(logPath, `--runScriptFile ${STUDIO_LOG.runScriptFile}\n`);
	return {
		append: (text = `${BOOTING_LINE}\n`) => {
			volume.appendFileSync(logPath, text);
		},
		logPath,
	};
}

export function growEachPoll(ownLog: OwnLogWriter, ms: number): void {
	const end = Date.now() + ms;
	while (Date.now() < end && vi.getTimerCount() > 0) {
		ownLog.append();
		vi.advanceTimersToNextTimer();
	}
}
