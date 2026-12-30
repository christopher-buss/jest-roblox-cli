import * as path from "node:path";

import type { SetupResolverFactory } from "#src/config/setup/setup-resolver.ts";

export function basenameSetupResolver(): SetupResolverFactory {
	return () => (input) => `Resolved/${path.basename(input)}`;
}
