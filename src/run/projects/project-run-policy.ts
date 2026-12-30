import type { DispatchKnobs } from "../../backends/dispatch-request.ts";
import type { TypecheckCliOptions } from "../../config/resolved/resolve-typecheck-config.ts";
import { resolveTypecheckConfig } from "../../config/resolved/resolve-typecheck-config.ts";
import type { ResolvedConfig } from "../../config/resolved/resolved-config.ts";
import type { TypecheckGroupPolicy } from "../../typecheck/typecheck-groups.ts";

export function buildProjectRunPolicy({
	cliTypecheck,
	rootConfig,
}: {
	cliTypecheck: TypecheckCliOptions;
	rootConfig: ResolvedConfig;
}): { dispatch: DispatchKnobs; typecheck: TypecheckGroupPolicy } {
	const typecheck = resolveTypecheckConfig({ cli: cliTypecheck, root: rootConfig.typecheck });
	return {
		dispatch: { parallel: rootConfig.parallel, vmParallel: rootConfig.experimentalVmParallel },
		typecheck: {
			ignoreSourceErrors: typecheck.ignoreSourceErrors,
			spawnTimeout: typecheck.spawnTimeout,
			timeout: rootConfig.timeout,
		},
	};
}
