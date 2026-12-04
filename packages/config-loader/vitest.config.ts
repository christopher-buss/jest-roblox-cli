import { defineConfig, mergeConfig } from "vitest/config";

import { sharedConfig, unitProject } from "../../vitest.shared.ts";
import { luauRawPlugin } from "./luau-raw-plugin.ts";

export default mergeConfig(
	sharedConfig,
	defineConfig({
		plugins: [luauRawPlugin()],
		test: {
			coverage: {
				exclude: ["src/**/*.luau", "src/**/*.spec.ts", "src/ports.ts"],
				include: ["src/**/*.ts"],
			},
			projects: [
				unitProject,
				{
					extends: true,
					test: {
						name: "integration",
						include: ["test/integration/**/*.spec.ts"],
						testTimeout: 60_000,
					},
				},
			],
		},
	}),
);
