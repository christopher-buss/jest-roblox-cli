import "vitest";

/** Adds the Stryker run mode to the context Vitest provides. */
module "vitest" {
	/** Values the global setup provides to each test file. */
	interface ProvidedContext {
		/** Which run `@stryker-mutator/vitest-runner` is driving, if any. */
		mode?: "dry-run" | "mutant";
	}
}
