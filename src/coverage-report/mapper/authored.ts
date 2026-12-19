import type { AuthoredItems } from "../../coverage-data/coverage-map.ts";
import type { RawCoverageData } from "../../coverage-data/raw-coverage.ts";
import { resolveSourcePath } from "../../coverage-data/source-path.ts";
import type { PendingCoverage } from "./pending.ts";
import { fileStatementsFor, pendingListFor } from "./pending.ts";
import type { SourceMapped } from "./source-mapped.ts";
import { mapFileBranches } from "./source-mapped.ts";

export function mapAuthoredFile({
	authored,
	fileCoverage,
	pending,
	resources,
	sourcePath,
}: {
	authored: AuthoredItems;
	fileCoverage: RawCoverageData[string];
	pending: PendingCoverage;
	resources: SourceMapped;
	sourcePath: string;
}): void {
	const tsPath = resolveSourcePath(sourcePath, resources.sourceMapDirectory);
	const statements = fileStatementsFor(pending.statements, tsPath);
	for (const [id, { location }] of Object.entries(authored.statements)) {
		pendingListFor(statements, location.start.line).push({
			end: { ...location.end },
			hitCount: fileCoverage.s[id] ?? 0,
			start: { ...location.start },
		});
	}

	const functions = pendingListFor(pending.functions, tsPath);
	for (const [id, { name, location }] of Object.entries(authored.functions)) {
		functions.push({
			name,
			hitCount: fileCoverage.f?.[id] ?? 0,
			loc: { end: { ...location.end }, start: { ...location.start } },
		});
	}

	mapFileBranches({ fileCoverage, pendingBranches: pending.branches, resources });
}
