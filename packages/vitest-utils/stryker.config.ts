import { fileURLToPath } from "node:url";

import {
	type PartialStrykerOptions,
	sharedConfig,
	vitestOptions,
} from "../../stryker.shared.config.ts";

const config: PartialStrykerOptions = {
	...sharedConfig,
	mutate: [...(sharedConfig.mutate ?? []), "!src/setup/**"],
	tsconfigFile: "tsconfig.json",
	vitest: vitestOptions(fileURLToPath(new URL("./vitest.stryker.config.ts", import.meta.url))),
};

export default config;
