import assert from "node:assert/strict";

import type { SourceLocation } from "../../coverage-data/coverage-map.ts";
import type {
	MappedCoverageResult,
	MappedFileCoverage,
	MappedPosition,
	MappedSpan,
} from "./mapper.ts";

export interface PendingStatement {
	end: MappedPosition;
	hitCount: number;
	start: MappedPosition;
}

export type FileStatements = Map<number, Array<PendingStatement>>;

export interface PendingBranch {
	armHitCounts: Array<number>;
	loc: MappedSpan;
	locations: Array<MappedSpan>;
	type: string;
}

export interface PendingCoverage {
	branches: Map<string, Array<PendingBranch>>;
	functions: Map<string, Array<PendingFunction>>;
	statements: Map<string, FileStatements>;
}

interface PendingFunction {
	name: string;
	hitCount: number;
	loc: MappedSpan;
}

interface PushPendingBranchOptions {
	armHitCounts: Array<number>;
	entry: { locations: ReadonlyArray<SourceLocation>; type: string };
	fileBranches: Array<PendingBranch>;
	locations: PendingBranch["locations"];
}

export function createPendingCoverage(): PendingCoverage {
	return { branches: new Map(), functions: new Map(), statements: new Map() };
}

export function pendingListFor<K, T>(pending: Map<K, Array<T>>, key: K): Array<T> {
	return getOrCreate({ key, create: () => [], map: pending });
}

export function fileStatementsFor(
	pending: Map<string, FileStatements>,
	key: string,
): FileStatements {
	return getOrCreate({ key, create: (): FileStatements => new Map(), map: pending });
}

export function pushPendingBranch({
	armHitCounts,
	entry,
	fileBranches,
	locations,
}: PushPendingBranchOptions): void {
	const firstLocation = locations[0];
	const lastLocation = locations.at(-1);
	assert(firstLocation !== undefined && lastLocation !== undefined);

	fileBranches.push({
		armHitCounts: entry.locations.map((_, index) => armHitCounts[index] ?? 0),
		loc: {
			end: lastLocation.end,
			start: firstLocation.start,
		},
		locations,
		type: entry.type,
	});
}

export function buildMappedResult({
	branches,
	functions,
	statements,
}: PendingCoverage): MappedCoverageResult {
	const files: Record<string, MappedFileCoverage> = {};

	const allPaths = new Set([...statements.keys(), ...functions.keys(), ...branches.keys()]);

	for (const tsPath of allPaths) {
		const file = {
			b: {},
			branchMap: {},
			f: {},
			fnMap: {},
			path: tsPath,
			s: {},
			statementMap: {},
		} satisfies MappedFileCoverage;

		populateStatements(file, statements.get(tsPath));
		populateFunctions(file, functions.get(tsPath));
		populateBranches(file, branches.get(tsPath));

		files[tsPath] = file;
	}

	return { files };
}

function getOrCreate<K, V>({
	key,
	create,
	map,
}: {
	create: () => NoInfer<V>;
	key: K;
	map: Map<K, V>;
}): V {
	let value = map.get(key);
	if (value === undefined) {
		value = create();
		map.set(key, value);
	}

	return value;
}

function populateStatements(
	file: MappedFileCoverage,
	fileStatements: FileStatements | undefined,
): void {
	if (fileStatements === undefined) {
		return;
	}

	let index = 0;
	for (const lineStatements of fileStatements.values()) {
		for (const statement of lineStatements) {
			const id = String(index);
			file.statementMap[id] = {
				end: statement.end,
				start: statement.start,
			};
			file.s[id] = statement.hitCount;
			index++;
		}
	}
}

function populateFunctions(
	file: MappedFileCoverage,
	fileFunctions: Array<PendingFunction> | undefined,
): void {
	if (fileFunctions === undefined) {
		return;
	}

	let functionIndex = 0;
	for (const func of fileFunctions) {
		const id = String(functionIndex);
		file.fnMap[id] = { name: func.name, loc: func.loc };
		file.f[id] = func.hitCount;
		functionIndex++;
	}
}

function populateBranches(
	file: MappedFileCoverage,
	fileBranches: Array<PendingBranch> | undefined,
): void {
	if (fileBranches === undefined) {
		return;
	}

	let branchIndex = 0;
	for (const branch of fileBranches) {
		const id = String(branchIndex);
		file.branchMap[id] = {
			loc: branch.loc,
			locations: branch.locations,
			type: branch.type,
		};
		file.b[id] = branch.armHitCounts;
		branchIndex++;
	}
}
