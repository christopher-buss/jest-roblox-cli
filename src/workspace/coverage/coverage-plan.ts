import { pickCoverageSettings } from "../../config/resolved/coverage-settings.ts";
import type { WorkspaceCoverageOptions } from "../../shadow/workspace-prepare.ts";
import type { prepareWorkspaceCoverageMap } from "./coverage-attach.ts";

export function buildWorkspaceCoveragePlan({
	contexts,
	loaded,
	pending,
}: Pick<
	Parameters<typeof prepareWorkspaceCoverageMap>[0],
	"contexts" | "loaded" | "pending"
>): Pick<WorkspaceCoverageOptions, "packages"> {
	const pendingPackageNames = new Set(pending.map((entry) => entry.job.pkg));
	const coverageOptIn = new Set(
		contexts.filter((ctx) => ctx.pkgConfig.collectCoverage).map((ctx) => ctx.info.name),
	);
	return {
		packages: loaded
			.filter(
				({ info }) => pendingPackageNames.has(info.name) && coverageOptIn.has(info.name),
			)
			.map(({ descriptor, pkgConfig }) => {
				return { ...descriptor, ...pickCoverageSettings(pkgConfig) };
			}),
	};
}
