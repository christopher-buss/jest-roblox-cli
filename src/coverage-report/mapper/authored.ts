import type { AuthoredItems } from "../../coverage-data/coverage-map.ts";
import type { RawCoverageData } from "../../coverage-data/raw/raw-coverage.ts";
import { resolveSourcePath } from "../../coverage-data/source-path.ts";
import type { PendingBranch, PendingCoverage } from "./pending.ts";
import { fileStatementsFor, pendingListFor } from "./pending.ts";

export function mapAuthoredFile({
	authored,
	fileCoverage,
	pending,
	sourceMapDirectory,
	sourcePath,
}: {
	authored: AuthoredItems;
	fileCoverage: RawCoverageData[string];
	pending: PendingCoverage;
	sourceMapDirectory: string;
	sourcePath: string;
}): void {
	const tsPath = resolveSourcePath(sourcePath, sourceMapDirectory);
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

	pendingListFor(pending.branches, tsPath).push(...branchesOf(authored, fileCoverage));
}

function branchesOf(
	authored: AuthoredItems,
	fileCoverage: RawCoverageData[string],
): Array<PendingBranch> {
	return Object.entries(authored.branches).map(([id, { location, locations, type }]) => {
		const hits = fileCoverage.b?.[id] ?? [];
		return {
			armHitCounts: locations.map((_, index) => hits[index] ?? 0),
			loc: { end: { ...location.end }, start: { ...location.start } },
			locations: locations.map(({ end, start }) => {
				return { end: { ...end }, start: { ...start } };
			}),
			type,
		};
	});
}
