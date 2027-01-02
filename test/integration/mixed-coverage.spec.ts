import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import {
	type CoverageOwnership,
	DEFAULT_CONFIG,
	prepareArtifactsAsync,
	type ResolvedConfig,
	runJestRobloxAsync,
} from "@isentinel/jest-roblox/api";

import { type } from "arktype";
import { createHash } from "node:crypto";
import * as path from "node:path";
import process from "node:process";
import { stripVTControlCharacters } from "node:util";
import { describe, it, vi } from "vitest";

import { outputRunAsync } from "#src/output/output.ts";
import { nodeRunSeams } from "#src/run/seams.ts";
import sloptorBranchesLuau from "#test/fixtures/authored-coverage/sloptor/branches.luau";
import sloptorBranchesMap from "#test/fixtures/authored-coverage/sloptor/branches.luau.map";
import { createFakeRengine } from "#test/helpers/integration/fake-r-engine.ts";
import { posixPath } from "#test/helpers/posix-path.ts";

const ROOT = "/project";
const KEY_ROOT = posixPath(path.resolve(ROOT));
const NATIVE = `${KEY_ROOT}/out/switch.luau`;
const GENERATED = `${KEY_ROOT}/out/branches.luau`;
const SOURCE = `${KEY_ROOT}/src/branches.ts`;

const SWITCH_LUAU = [
	"local function pick(value)",
	'\tif value == "a" then',
	"\t\treturn 1",
	"\tend",
	'\tif value == "b" then',
	"\t\treturn 2",
	"\tend",
	"\treturn 0",
	"end",
	"return { pick = pick }",
	"",
].join("\n");

const BRANCHES_TS = type("string.json.parse")
	.to({ sourcesContent: ["string"] })
	.assert(sloptorBranchesMap).sourcesContent[0];

const JEST_RESULT = {
	numFailedTests: 0,
	numPassedTests: 1,
	numPendingTests: 0,
	numTotalTests: 1,
	startTime: 0,
	success: true,
	testResults: [
		{
			numFailingTests: 0,
			numPassingTests: 1,
			numPendingTests: 0,
			testFilePath: "ReplicatedStorage/client/branches.spec",
			testResults: [
				{
					ancestorTitles: [],
					failureMessages: [],
					fullName: "runs",
					status: "passed",
					title: "runs",
				},
			],
		},
	],
};

const reportSchema = type({
	"[string]": {
		b: "Record<string, number[]>",
		branchMap: "Record<string, object>",
		f: "Record<string, number>",
		fnMap: "Record<string, object>",
		s: "Record<string, number>",
		statementMap: "Record<string, object>",
	},
});

type ReportedFile = (typeof reportSchema.infer)[string];

interface PerTestEntry {
	delta: Record<string, { s: Array<number> }>;
	testCaseId: string;
	testFilePath: string;
}

interface Hits {
	b: Array<Array<number>>;
	f: Array<number>;
	s: Array<number>;
}

type Project = ReturnType<typeof createProject>;
type RunResult = Awaited<ReturnType<typeof startRun>["run"]>;

function sha256(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

function createProject({ hasSource = true }: { hasSource?: boolean } = {}) {
	const memory = createMemoryFileSystem({
		[`${ROOT}/default.project.json`]: JSON.stringify({
			name: "test",
			tree: { $className: "DataModel", ReplicatedStorage: { client: { $path: "out" } } },
		}),
		[`${ROOT}/out/branches.luau.map`]: sloptorBranchesMap,
		[`${ROOT}/out/branches.luau`]: sloptorBranchesLuau,
		[`${ROOT}/out/branches.spec.luau`]: "",
		[`${ROOT}/out/switch.luau`]: SWITCH_LUAU,
		[`${ROOT}/src/branches.spec.ts`]: "",
		...(hasSource ? { [SOURCE]: BRANCHES_TS } : {}),
	});
	const ownership = {
		complete: true,
		files: [
			{ origin: "native", path: "out/switch.luau" },
			{
				origin: "generated",
				path: "out/branches.luau",
				sha256: sha256(sloptorBranchesLuau),
				source: { path: "src/branches.ts", sha256: sha256(BRANCHES_TS) },
				sourceMap: { path: "out/branches.luau.map", sha256: sha256(sloptorBranchesMap) },
			},
		],
	} satisfies CoverageOwnership;
	return {
		...memory,
		config: {} as Partial<ResolvedConfig>,
		ownership: ownership as CoverageOwnership | undefined,
		placeBuilds: 0,
	};
}

function runConfig(project: Project): ResolvedConfig {
	return {
		...structuredClone(DEFAULT_CONFIG),
		backend: "r-engine",
		collectCoverage: true,
		...(project.ownership === undefined ? {} : { coverageOwnership: project.ownership }),
		coverageReporters: ["text-summary"],
		coverageThreshold: { branches: 100, functions: 100, lines: 100, statements: 100 },
		formatters: ["default"],
		luauRoots: ["out"],
		rojoProject: `${KEY_ROOT}/default.project.json`,
		rootDir: KEY_ROOT,
		testMatch: ["**/*.spec.ts"],
		...project.config,
	};
}

function fakeEngine(
	project: Project,
	coverage: Record<string, Hits>,
	perTestCoverage: Array<PerTestEntry>,
) {
	const fake = createFakeRengine({
		jobs: [
			{
				jestOutput: JSON.stringify({
					runner: { coverage, perTestCoverage },
					success: true,
					value: JEST_RESULT,
				}),
			},
		],
		version: "r-engine 0.30.0",
		writeFile: (filePath, contents) => {
			project.placeBuilds += 1;
			project.fileSystem.writeFileSync(filePath, contents);
		},
	});
	return {
		fake,
		seams: { ...nodeRunSeams(), childProcess: fake.childProcess, tsconfigReader: () => null },
	};
}

function startRun(project: Project, coverage: Record<string, Hits> = {}) {
	const { fake, seams } = fakeEngine(project, coverage, []);
	const run = runJestRobloxAsync({
		cli: {},
		config: runConfig(project),
		fileSystem: project.fileSystem,
		seams,
	});
	return { fake, run };
}

const manifestSchema = type({
	files: type({
		"[string]": {
			"coveringTestIds?": "Record<string, string[]>",
			"staticStatementIds?": "string[]",
		},
	}),
});

async function attributionAsync(
	project: Project,
	coverage: Record<string, Hits>,
	perTestCoverage: Array<PerTestEntry>,
) {
	const { seams } = fakeEngine(project, coverage, perTestCoverage);
	const { coverageManifestPath } = await prepareArtifactsAsync(runConfig(project), {
		fileSystem: project.fileSystem,
		seams,
	});
	const { files } = manifestSchema.assert(
		JSON.parse(project.volume.readFileSync(coverageManifestPath, "utf-8")),
	);
	return Object.fromEntries(
		Object.entries(files).map(([fileKey, record]) => [
			relativeKey(fileKey),
			{ covering: record.coveringTestIds ?? {}, static: record.staticStatementIds ?? [] },
		]),
	);
}

function apiFiles(result: RunResult) {
	return reportSchema.assert(result.coverage!.units[0]!.universe.files);
}

function everyItemHit(file: ReportedFile): Hits {
	return {
		b: Object.values(file.branchMap).map((_, index) => file.b[String(index)]!.map(() => 1)),
		f: Object.keys(file.fnMap).map(() => 1),
		s: Object.keys(file.statementMap).map(() => 1),
	};
}

async function outputAsync(project: ReturnType<typeof createProject>, result: RunResult) {
	vi.spyOn(console, "error").mockImplementation(() => {});
	vi.spyOn(console, "log").mockImplementation(() => {});
	const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
	const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
	const exitCode = await outputRunAsync({
		dependencies: { fileSystem: project.fileSystem },
		result,
	});
	function printed(spy: typeof stdout): Array<string> {
		return spy.mock.calls.flatMap(([chunk]) => {
			return stripVTControlCharacters(String(chunk)).split("\n");
		});
	}

	return {
		exitCode,
		istanbul: Object.fromEntries(
			printed(stdout).flatMap((line) => {
				const match =
					/^(Statements|Branches|Functions)\s*: [\d.]+% \( (\d+)\/(\d+) \)/u.exec(line);
				return match === null ? [] : [[match[1]!, `${match[2]!}/${match[3]!}`]];
			}),
		),
		thresholdFailures: printed(stderr).filter((line) => {
			return line.startsWith("Coverage threshold not met");
		}),
	};
}

function apiTotals(files: Record<string, ReportedFile>): Record<string, string> {
	const all = Object.values(files);
	function total(counts: Array<number>): string {
		return `${String(counts.filter((count) => count > 0).length)}/${String(counts.length)}`;
	}

	return {
		Branches: total(all.flatMap((file) => Object.values(file.b).flat())),
		Functions: total(all.flatMap((file) => Object.values(file.f))),
		Statements: total(all.flatMap((file) => Object.values(file.s))),
	};
}

async function everyItemHitAsync(project: ReturnType<typeof createProject>) {
	const none = { b: [], f: [], s: [] };
	const files = apiFiles(await startRun(project, { [GENERATED]: none, [NATIVE]: none }).run);
	return {
		[GENERATED]: everyItemHit(files[SOURCE]!),
		[NATIVE]: everyItemHit(files[NATIVE]!),
	};
}

const NO_HITS = { [GENERATED]: { b: [], f: [], s: [] }, [NATIVE]: { b: [], f: [], s: [] } };

function relativeKey(filePath: string): string {
	return path.posix.relative(KEY_ROOT, filePath);
}

function itemCounts(result: RunResult): Record<string, string> {
	return Object.fromEntries(
		Object.entries(apiFiles(result)).map(([filePath, file]) => {
			const sizes = [file.statementMap, file.fnMap, file.branchMap].map((items) => {
				return Object.keys(items).length;
			});
			return [relativeKey(filePath), sizes.join("/")];
		}),
	);
}

async function rerunAfterAsync(project: Project, change: (project: Project) => void) {
	await startRun(project, NO_HITS).run;
	change(project);
	const builds = project.placeBuilds;
	const writes = vi.spyOn(project.fileSystem, "writeFileSync");
	const result = await startRun(project, NO_HITS).run;
	const shadowWrites = writes.mock.calls
		.map(([filePath]) => posixPath(String(filePath)))
		.filter((filePath) => filePath.includes(".jest-roblox/coverage/out/"))
		.filter((filePath) => filePath.endsWith(".luau"))
		.map((filePath) => path.posix.basename(filePath))
		.toSorted();
	writes.mockRestore();
	return { items: itemCounts(result), placeRebuilt: project.placeBuilds > builds, shadowWrites };
}

function rewrite(project: Project, relative: string, edit: (text: string) => string): string {
	const filePath = `${ROOT}/${relative}`;
	const text = edit(project.volume.readFileSync(filePath, "utf-8"));
	project.volume.writeFileSync(filePath, text);
	return sha256(text);
}

function generatedEntry(project: Project) {
	const entry = project.ownership?.files.find((file) => file.path === "out/branches.luau");
	if (entry?.origin !== "generated") {
		throw new Error("the project declares no generated file");
	}

	return entry;
}

const sourceMapSchema = type("string.json.parse").to({ "[string]": "unknown" });

function editSource(text: string): string {
	return `${text}// edited\n`;
}

const BASELINE = { "out/switch.luau": "7/1/2", "src/branches.ts": "44/16/22" };

const REUSE_CASES = [
	["nothing", () => {}, { items: BASELINE, placeRebuilt: false, shadowWrites: [] }],
	[
		"a restore of identical bytes",
		(project: Project) => {
			for (const relative of [
				"out/branches.luau",
				"out/branches.luau.map",
				"out/switch.luau",
			]) {
				rewrite(project, relative, (text) => text);
			}
		},
		{ items: BASELINE, placeRebuilt: false, shadowWrites: [] },
	],
	[
		"only the TypeScript source",
		(project: Project) => {
			const entry = generatedEntry(project);
			entry.source.sha256 = rewrite(project, "src/branches.ts", editSource);
			entry.sourceMap.sha256 = rewrite(project, "out/branches.luau.map", (text) => {
				return JSON.stringify({
					...sourceMapSchema.assert(text),
					sourcesContent: [editSource(BRANCHES_TS)],
				});
			});
		},
		{ items: BASELINE, placeRebuilt: true, shadowWrites: ["branches.luau"] },
	],
	[
		"only the source map",
		(project: Project) => {
			generatedEntry(project).sourceMap.sha256 = rewrite(
				project,
				"out/branches.luau.map",
				(text) => text.replace('"file":"branches.luau"', '"file":"renamed.luau"'),
			);
		},
		{ items: BASELINE, placeRebuilt: true, shadowWrites: ["branches.luau"] },
	],
	[
		"only the ownership",
		(project: Project) => {
			project.ownership = {
				complete: true,
				files: [
					{ origin: "native", path: "out/switch.luau" },
					{ origin: "native", path: "out/branches.luau" },
				],
			};
		},
		{
			items: { "out/branches.luau": "110/16/39", "out/switch.luau": "7/1/2" },
			placeRebuilt: true,
			shadowWrites: ["branches.luau"],
		},
	],
	[
		"only the selection",
		(project: Project) => {
			project.config = { collectCoverageFrom: ["out/switch.luau"] };
		},
		{
			items: { "out/switch.luau": "7/1/2" },
			placeRebuilt: true,
			shadowWrites: ["branches.luau"],
		},
	],
	[
		"only the policy",
		(project: Project) => {
			project.ownership = undefined;
		},
		{
			items: { "out/switch.luau": "7/1/2", "src/branches.ts": "74/16/39" },
			placeRebuilt: true,
			shadowWrites: ["branches.luau"],
		},
	],
] as const;

describe("mixed coverage", () => {
	it("should fail a 100% gate on the native arm no test runs and on no generated helper", async ({
		expect,
	}) => {
		expect.assertions(5);

		const project = createProject();
		const hits = await everyItemHitAsync(project);
		hits[NATIVE]!.b[1]![0] = 0;
		const result = await startRun(project, hits).run;
		const files = apiFiles(result);
		const { exitCode, istanbul, thresholdFailures } = await outputAsync(project, result);

		expect(Object.keys(files).toSorted()).toStrictEqual([NATIVE, SOURCE]);
		expect(Object.values(files[NATIVE]!.b)).toStrictEqual([
			[1, 1],
			[0, 1],
		]);
		expect([istanbul, apiTotals(files)]).toStrictEqual([
			{ Branches: "52/53", Functions: "17/17", Statements: "51/51" },
			{ Branches: "52/53", Functions: "17/17", Statements: "51/51" },
		]);
		expect(thresholdFailures).toStrictEqual([
			"Coverage threshold not met for branches: 98.11% < 100%",
		]);
		expect(exitCode).toBe(1);
	});

	it("should pass a 100% gate once every authored item and native arm runs", async ({
		expect,
	}) => {
		expect.assertions(4);

		const project = createProject();
		const result = await startRun(project, await everyItemHitAsync(project)).run;
		const files = apiFiles(result);
		const { exitCode, istanbul, thresholdFailures } = await outputAsync(project, result);

		expect(Object.keys(files[SOURCE]!.branchMap)).toHaveLength(22);
		expect([istanbul, apiTotals(files)]).toStrictEqual([
			{ Branches: "53/53", Functions: "17/17", Statements: "51/51" },
			{ Branches: "53/53", Functions: "17/17", Statements: "51/51" },
		]);
		expect(thresholdFailures).toStrictEqual([]);
		expect(exitCode).toBe(0);
	});

	it("should refuse the run when the TypeScript source of a generated file is gone", async ({
		expect,
	}) => {
		expect.assertions(2);

		const project = createProject({ hasSource: false });
		const { fake, run } = startRun(project);

		await expect(run).rejects.toThrow(
			"coverageOwnership rejected 1 file(s):\n  out/branches.luau: missing source src/branches.ts",
		);
		expect(fake.requests).toHaveLength(0);
	});

	it.for(REUSE_CASES)(
		"should rebuild only what changing %s affects",
		async ([, change, expected], { expect }) => {
			expect.assertions(1);

			await expect(rerunAfterAsync(createProject(), change)).resolves.toStrictEqual(expected);
		},
	);

	it("should refuse a source edit the source map does not carry", async ({ expect }) => {
		expect.assertions(1);

		const project = createProject();
		await startRun(project, NO_HITS).run;
		generatedEntry(project).source.sha256 = rewrite(project, "src/branches.ts", editSource);

		await expect(startRun(project, NO_HITS).run).rejects.toThrow(
			"out/branches.luau: stale source map: its embedded source differs from the source",
		);
	});

	it("should refresh Per-test Attribution and credit no test with a Static Statement", async ({
		expect,
	}) => {
		expect.assertions(2);

		const project = createProject();
		const spec = "ReplicatedStorage/client/branches.spec";
		const first = await attributionAsync(
			project,
			{
				[GENERATED]: { b: [], f: [], s: [2, 1, 1] },
				[NATIVE]: { b: [], f: [], s: [1, 1] },
			},
			[
				{
					delta: { [GENERATED]: { s: [1] }, [NATIVE]: { s: [2] } },
					testCaseId: "one",
					testFilePath: spec,
				},
				{ delta: { [GENERATED]: { s: [1, 2] } }, testCaseId: "two", testFilePath: spec },
			],
		);
		project.ownership = {
			complete: true,
			files: [
				{ origin: "native", path: "out/switch.luau" },
				{ origin: "native", path: "out/branches.luau" },
			],
		};
		const second = await attributionAsync(
			project,
			{ [GENERATED]: { b: [], f: [], s: [0, 0, 0, 0, 1] } },
			[{ delta: { [GENERATED]: { s: [5] } }, testCaseId: "one", testFilePath: spec }],
		);

		expect(first).toStrictEqual({
			"out/branches.luau": {
				covering: { 1: [`${spec}::one`, `${spec}::two`], 2: [`${spec}::two`] },
				static: ["3"],
			},
			"out/switch.luau": { covering: { 2: [`${spec}::one`] }, static: ["1"] },
		});
		expect(second).toStrictEqual({
			"out/branches.luau": { covering: { 5: [`${spec}::one`] }, static: [] },
			"out/switch.luau": { covering: {}, static: [] },
		});
	});
});
