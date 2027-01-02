import type { ConfigValue } from "@isentinel/config-loader";

import { memoryConfigRequest as makeMemoryConfigRequest } from "#test/helpers/config-request.ts";

export const memoryConfigRequest: typeof makeMemoryConfigRequest<ConfigValue> =
	makeMemoryConfigRequest<ConfigValue>;
