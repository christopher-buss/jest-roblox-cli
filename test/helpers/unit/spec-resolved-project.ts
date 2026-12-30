import type { ResolvedProjectConfig } from "#src/config/projects/projects.ts";
import type { ResolvedConfig } from "#src/config/resolved/resolved-config.ts";
import { createResolvedConfig } from "#test/helpers/unit/resolved-config.ts";

export function makeResolvedProject(
	overrides: Partial<ResolvedProjectConfig> = {},
): ResolvedProjectConfig {
	const config = {
		...createResolvedConfig(),
		rootDir: "/root",
	} satisfies ResolvedConfig;
	return {
		config,
		displayName: "client",
		exclude: [],
		include: ["src/client/**/*.spec.ts"],
		outDir: "out/client",
		projects: ["ReplicatedStorage/client"],
		rojoMounts: [{ dataModelPath: "ReplicatedStorage/client", fsPath: "out/client" }],
		testMatch: ["**/*.spec"],
		...overrides,
	};
}
