import { execFileSync } from "node:child_process";
import type { TestProject } from "vitest/node";

import { sweepStaleSandboxes } from "#test/helpers/integration/sandbox-root.ts";

export default function globalSetup({ provide }: TestProject): void {
	sweepStaleSandboxes();
	provide("rojoOnPath", toolRuns("rojo"));
}

function toolRuns(command: string): boolean {
	try {
		execFileSync(command, ["--version"], { stdio: "pipe", timeout: 10_000, windowsHide: true });
		return true;
	} catch {
		return false;
	}
}
