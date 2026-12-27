import { sweepStaleSandboxes } from "#test/helpers/e2e/sandbox-root.ts";

export default function globalSetup(): void {
	sweepStaleSandboxes();
}
