import { precompile } from "@ark/aot/unplugin";

import { defineConfig, mergeConfig } from "vitest/config";

import { sharedConfig, unitProject } from "../../vitest.shared.ts";

const setupFiles = ["./test/setup/load-fetch.ts"];

export default mergeConfig(
	sharedConfig,
	defineConfig({
		test: {
			coverage: {
				exclude: ["src/**/*-types.ts", "src/**/*.d.ts"],
				reporter: ["text", "json", "json-summary"],
			},
			projects: [
				mergeConfig(unitProject, {
					plugins: [precompile.vite({ cwd: import.meta.dirname })],
					test: {
						deps: {
							optimizer: {
								ssr: {
									include: ["arktype"],
								},
							},
						},
						setupFiles,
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
							include: ["src/**/*.spec-d.ts", "test/helpers/**/*.spec-d.ts"],
							only: true,
							tsconfig: "./tsconfig.spec.json",
						},
					},
				},
				{
					extends: true,
					test: { name: "integration", include: ["test/integration/**/*.spec.ts"] },
				},
			],
		},
	}),
);
