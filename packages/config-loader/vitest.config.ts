import { defineConfig, mergeConfig } from "vitest/config";

import { integrationProject, sharedConfig, unitProject } from "../../vitest.shared.ts";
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
				integrationProject,
				{
					extends: true,
					test: {
						name: "contract",
						env: { JITI_FS_CACHE: "0" },
						include: ["test/contract/**/*.spec.ts"],
					},
				},
				{
					extends: true,
					test: {
						name: "e2e",
						include: ["test/e2e/**/*.spec.ts"],
						testTimeout: 60_000,
					},
				},
			],
		},
	}),
);
