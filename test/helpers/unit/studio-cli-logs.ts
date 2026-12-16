import * as path from "node:path";
import { type TestContext, vi } from "vitest";

export const OUTPUT_FILE = path.resolve("/repo/.jest-roblox/studio-cli/output.log");

export const STUDIO_LOGS = path.resolve("/logs");

export const STUDIO_LOG = {
	directory: STUDIO_LOGS,
	launchedAtMs: 0,
	runScriptFile: "C:/repo/.jest-roblox/studio-cli/bootstrap.server.luau",
};

export function useFakeTimeouts(onTestFinished: TestContext["onTestFinished"]): void {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}
