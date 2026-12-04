import { defineConfig, mergeConfig } from "vitest/config";

import { sharedConfig } from "../../vitest.shared.ts";
import { strykerConfig } from "../../vitest.stryker.shared.ts";
import { luauRawPlugin } from "./luau-raw-plugin.ts";

export default mergeConfig(
	mergeConfig(sharedConfig, strykerConfig),
	defineConfig({ plugins: [luauRawPlugin()] }),
);
