import "vitest";

module "vitest" {
	interface ProvidedContext {
		installedFixtureRoot: string;
		rojoOnPath: boolean;
	}
}
