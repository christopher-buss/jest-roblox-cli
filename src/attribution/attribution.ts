import type {
	CoverageManifest,
	InstrumentedFileRecord,
	TestRecord,
} from "../coverage-data/manifest/manifest.ts";
import type { RawCoverageData } from "../coverage-data/raw/raw-coverage.ts";
import type { PerTestCoverageEntry } from "../protocol/coverage.ts";
import type { TestSourceResolver } from "./test-source.ts";

/** Per-test attribution harvested from one run. */
export interface AttributionResult {
	/** Per Luau file: statement id → ids of the tests that covered it. */
	coveringTestIds: Record<string, Record<string, Array<string>>>;
	/** Per Luau file: Static Statement ids, hit outside every test. */
	staticStatementIds: Record<string, Array<string>>;
	/** Every test the run reported, including those that covered nothing. */
	tests: Array<TestRecord>;
}

type HitCounts = Record<string, Record<string, number>>;

export function harvestAttribution({
	cumulative,
	entries,
	resolveTestSource,
}: {
	cumulative: RawCoverageData;
	entries: ReadonlyArray<PerTestCoverageEntry>;
	resolveTestSource: TestSourceResolver;
}): AttributionResult {
	const tests: Array<TestRecord> = [];
	const coveringTestIds: AttributionResult["coveringTestIds"] = {};
	const creditedHits: HitCounts = {};

	for (const entry of entries) {
		const testId = `${entry.testFilePath}::${entry.testCaseId}`;

		tests.push({
			...resolveTestSource(entry.testFilePath, entry.testCaseId),
			testCaseId: entry.testCaseId,
			testFilePath: entry.testFilePath,
			testId,
		});

		const coveredFiles = Object.entries(entry.delta).filter(
			([, fileDelta]) => fileDelta.s.length > 0,
		);
		for (const [fileKey, fileDelta] of coveredFiles) {
			const fileAttribution = (coveringTestIds[fileKey] ??= {});
			const hits = (creditedHits[fileKey] ??= {});
			for (const [index, statementId] of fileDelta.s.entries()) {
				(fileAttribution[statementId] ??= []).push(testId);
				hits[statementId] = (hits[statementId] ?? 0) + (fileDelta.hits?.[index] ?? 1);
			}
		}
	}

	return {
		coveringTestIds,
		staticStatementIds: deriveStatic(cumulative, creditedHits),
		tests,
	};
}

export function applyAttribution(
	manifest: CoverageManifest,
	attribution: AttributionResult,
): CoverageManifest {
	const files: CoverageManifest["files"] = {};
	for (const [fileKey, record] of Object.entries(manifest.files)) {
		files[fileKey] = clearAttribution(record);
	}

	for (const [fileKey, coveringTestIds] of Object.entries(attribution.coveringTestIds)) {
		const record = files[fileKey];
		if (record !== undefined) {
			files[fileKey] = { ...record, coveringTestIds };
		}
	}

	for (const [fileKey, staticStatementIds] of Object.entries(attribution.staticStatementIds)) {
		const record = files[fileKey];
		if (record !== undefined) {
			files[fileKey] = { ...record, staticStatementIds };
		}
	}

	return { ...manifest, files, tests: attribution.tests };
}

export function mergeAttribution(a: AttributionResult, b: AttributionResult): AttributionResult {
	const coveringTestIds: AttributionResult["coveringTestIds"] = {};
	for (const source of [a.coveringTestIds, b.coveringTestIds]) {
		for (const [fileKey, statementMap] of Object.entries(source)) {
			const fileAttribution = (coveringTestIds[fileKey] ??= {});
			for (const [statementId, testIds] of Object.entries(statementMap)) {
				(fileAttribution[statementId] ??= []).push(...testIds);
			}
		}
	}

	const staticStatementIds = mergeStatic(a.staticStatementIds, b.staticStatementIds);

	return { coveringTestIds, staticStatementIds, tests: [...a.tests, ...b.tests] };
}

function deriveStatic(
	cumulative: RawCoverageData,
	creditedHits: HitCounts,
): AttributionResult["staticStatementIds"] {
	const staticStatementIds: AttributionResult["staticStatementIds"] = {};
	for (const [fileKey, fileCoverage] of Object.entries(cumulative)) {
		const credited = creditedHits[fileKey];
		const ids = Object.entries(fileCoverage.s)
			.filter(([statementId, hitCount]) => hitCount > (credited?.[statementId] ?? 0))
			.map(([statementId]) => statementId);
		if (ids.length > 0) {
			staticStatementIds[fileKey] = ids;
		}
	}

	return staticStatementIds;
}

function clearAttribution(record: InstrumentedFileRecord): InstrumentedFileRecord {
	const cleared = { ...record };
	delete cleared.coveringTestIds;
	delete cleared.staticStatementIds;
	return cleared;
}

function mergeStatic(
	a: AttributionResult["staticStatementIds"],
	b: AttributionResult["staticStatementIds"],
): AttributionResult["staticStatementIds"] {
	const merged: AttributionResult["staticStatementIds"] = {};
	const fileKeys = new Set([...Object.keys(a), ...Object.keys(b)]);
	for (const fileKey of fileKeys) {
		merged[fileKey] = [...new Set([...(a[fileKey] ?? []), ...(b[fileKey] ?? [])])].sort(
			(first, second) => Number(first) - Number(second),
		);
	}

	return merged;
}
