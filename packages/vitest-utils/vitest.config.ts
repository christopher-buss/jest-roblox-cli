import { defineConfig, mergeConfig } from "vitest/config";

import {
	contractProject,
	integrationProject,
	sharedConfig,
	unitProject,
} from "../../vitest.shared.ts";

export default mergeConfig(
	sharedConfig,
	defineConfig({
		test: {
			coverage: {
				exclude: [
					"src/**/*-types.ts",
					"src/**/*.d.ts",
					"src/**/*.spec.ts",
					"src/**/*.spec-d.ts",
				],
				include: ["src/**/*.ts"],
				reporter: ["text", "json", "json-summary"],
			},
			projects: [
				unitProject,
				{
					extends: true,
					test: {
						name: "type",
						include: [],
						typecheck: {
							build: true,
							checker: "tsrs",
							enabled: true,
							include: ["src/**/*.spec-d.ts"],
							only: true,
							tsconfig: "./tsconfig.spec.json",
						},
					},
				},
				integrationProject,
				contractProject,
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
