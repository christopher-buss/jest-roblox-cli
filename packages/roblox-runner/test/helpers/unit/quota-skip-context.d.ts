import type { TestContext } from "vitest";

/** The parts of a running test that a quota skip uses. */
export type QuotaSkipContext = Pick<TestContext, "skip" | "task">;

/** What a live test tells `QuotaSkipReporter`. */
declare module "vitest" {
	/** The metadata that a test sends to the reporters. */
	interface TaskMeta {
		/** Why the quota stopped the test. */
		quotaRefusal?: string;
	}
}
