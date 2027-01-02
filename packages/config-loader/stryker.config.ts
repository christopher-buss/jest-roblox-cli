import { join } from "node:path";

import {
	type PartialStrykerOptions,
	sharedConfig,
	vitestOptions,
} from "../../stryker.shared.config.ts";

const config: PartialStrykerOptions = {
	...sharedConfig,
	mutate: [...(sharedConfig.mutate ?? []), "!src/ports.ts"],
	tsconfigFile: "tsconfig.json",
	vitest: vitestOptions(join(import.meta.dirname, "vitest.config.ts")),
};

export default config;
