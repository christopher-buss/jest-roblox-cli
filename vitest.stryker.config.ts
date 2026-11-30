import { defineConfig, mergeConfig } from "vitest/config";

import { baseConfig, sharedViteOptions, unitProject } from "./vitest.config.ts";

export default mergeConfig(
	baseConfig,
	defineConfig({
		...sharedViteOptions,
		test: {
			...unitProject.test,
			hookTimeout: 100,
			setupFiles: [
				...unitProject.test.setupFiles,
				"@isentinel/dev-vitest-utils/setup/stryker-dry-run-budget",
			],
			testTimeout: 100,
		},
	}),
);
