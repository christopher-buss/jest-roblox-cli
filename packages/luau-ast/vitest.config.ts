import { defineConfig, mergeConfig } from "vitest/config";

import { integrationProject, sharedConfig, unitProject } from "../../vitest.shared.ts";

export default mergeConfig(
	sharedConfig,
	defineConfig({
		test: {
			coverage: {
				exclude: [
					"src/wasm/compiler-embedded.ts",
					"src/wasm/parser-embedded.ts",
					"src/**/*-types.ts",
					"src/**/*.d.ts",
				],
				include: ["src/**/*.ts"],
				reporter: ["text", "json", "json-summary"],
			},
			projects: [
				mergeConfig(unitProject, {
					test: {
						setupFiles: ["./test/setup/warm-runtime.ts"],
					},
				}),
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
				{
					extends: true,
					test: { name: "e2e", include: ["test/e2e/**/*.spec.ts"] },
				},
			],
		},
	}),
);
