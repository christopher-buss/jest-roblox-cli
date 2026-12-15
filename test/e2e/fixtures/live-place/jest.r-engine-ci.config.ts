import { defineConfig } from "@isentinel/jest-roblox";

import config from "./jest.r-engine.config.ts";

export default defineConfig({
	...config,
	test: { ...config.test, ci: true },
});
