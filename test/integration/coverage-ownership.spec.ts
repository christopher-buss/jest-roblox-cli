import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import {
	type CoverageOwnership,
	DEFAULT_CONFIG,
	runJestRobloxAsync,
} from "@isentinel/jest-roblox/api";

import { createHash } from "node:crypto";
import * as path from "node:path";
import process from "node:process";
import { describe, it, vi } from "vitest";

import { outputRunAsync } from "#src/output/output.ts";
import { nodeRunSeams } from "#src/run/seams.ts";
import { createFakeRengine } from "#test/helpers/integration/fake-r-engine.ts";
import { posixPath } from "#test/helpers/posix-path.ts";
import { buildSourceMap } from "#test/helpers/source-map.ts";

const ROOT = "/project";
const KEY_ROOT = posixPath(path.resolve(ROOT));

const MATH_TS = "export function add(a: number, b: number): number {\n\treturn a + b;\n}\n";
const MATH_LUAU = "local function add(a, b)\n\treturn a + b\nend\nreturn {\n\tadd = add,\n}\n";
const SWITCH_LUAU = [
	"local function pick(value)",
	"\trepeat",
	'\t\tif value == "a" then',
	"\t\t\treturn 1",
	"\t\tend",
	'\t\tif value == "b" then',
	"\t\t\treturn 1",
	"\t\tend",
	'\t\tif value == "c" then',
	"\t\t\treturn 2",
	"\t\tend",
	"\t\tif value ~= nil then",
	"\t\t\treturn 2",
	"\t\tend",
	"\tuntil true",
	"\treturn 0",
	"end",
	"return { pick = pick }",
	"",
].join("\n");

function mathMap(file = "math.luau"): string {
	return buildSourceMap({
		file,
		segments: [
			{ generatedColumn: 0, generatedLine: 1, sourceColumn: 0, sourceLine: 1 },
			{ generatedColumn: 1, generatedLine: 2, sourceColumn: 1, sourceLine: 2 },
			{ generatedColumn: 12, generatedLine: 2, sourceColumn: 13, sourceLine: 2 },
			{ generatedColumn: 0, generatedLine: 3, sourceColumn: 0, sourceLine: 3 },
		],
		source: "../../src/client/math.ts",
		sourceContent: MATH_TS,
	});
}

const SWITCH_MAP = buildSourceMap({
	file: "switch.luau",
	segments: Array.from({ length: 18 }, (_, index) => {
		return { generatedColumn: 0, generatedLine: index + 1, sourceColumn: 0, sourceLine: 1 };
	}),
	source: "../../src/client/switch.ts",
});

function sha256(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

function ownership(map = mathMap()): CoverageOwnership {
	return {
		complete: true,
		files: [
			{
				origin: "generated",
				path: "out/client/math.luau",
				sha256: sha256(MATH_LUAU),
				source: { path: "src/client/math.ts", sha256: sha256(MATH_TS) },
				sourceMap: { path: "out/client/math.luau.map", sha256: sha256(map) },
			},
		],
	};
}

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
			testFilePath: "ReplicatedStorage/client/math.spec",
			testResults: [
				{
					ancestorTitles: [],
					failureMessages: [],
					fullName: "adds",
					status: "passed",
					title: "adds",
				},
			],
		},
	],
};

const HITS = {
	[`${KEY_ROOT}/out/client/math.luau`]: { f: [3], s: [3, 3, 3] },
	[`${KEY_ROOT}/out/client/switch.luau`]: {
		b: [
			[2, 2],
			[0, 2],
			[1, 1],
			[1, 0],
		],
		f: [4],
		s: [1, 4, 2, 2, 0, 2, 1, 1, 1, 0, 0, 1],
	},
};

function createProject(
	files: Record<string, string> = {},
): ReturnType<typeof createMemoryFileSystem> {
	return createMemoryFileSystem({
		[`${ROOT}/default.project.json`]: JSON.stringify({
			name: "test",
			tree: {
				$className: "DataModel",
				ReplicatedStorage: { client: { $path: "out/client" } },
			},
		}),
		[`${ROOT}/out/client/math.luau.map`]: mathMap(),
		[`${ROOT}/out/client/math.luau`]: MATH_LUAU,
		[`${ROOT}/out/client/math.spec.luau`]: "",
		[`${ROOT}/out/client/switch.luau.map`]: SWITCH_MAP,
		[`${ROOT}/out/client/switch.luau`]: SWITCH_LUAU,
		[`${ROOT}/src/client/math.spec.ts`]: "",
		[`${ROOT}/src/client/math.ts`]: MATH_TS,
		...files,
	});
}

function startRun(
	{ fileSystem }: ReturnType<typeof createMemoryFileSystem>,
	coverageOwnership: CoverageOwnership | undefined,
	{ collectCoverage = true }: { collectCoverage?: boolean } = {},
) {
	const seams = nodeRunSeams();
	const fake = createFakeRengine({
		jobs: [
			{
				jestOutput: JSON.stringify({
					runner: { coverage: HITS },
					success: true,
					value: JEST_RESULT,
				}),
			},
		],
		version: "r-engine 0.30.0",
		writeFile: (filePath, contents) => {
			fileSystem.writeFileSync(filePath, contents);
		},
	});
	const run = runJestRobloxAsync({
		cli: {},
		config: {
			...structuredClone(DEFAULT_CONFIG),
			backend: "r-engine",
			collectCoverage,
			coverageReporters: [],
			coverageThreshold: { branches: 100 },
			luauRoots: ["out/client"],
			rojoProject: `${KEY_ROOT}/default.project.json`,
			rootDir: KEY_ROOT,
			testMatch: ["**/*.spec.ts"],
			...(coverageOwnership === undefined ? {} : { coverageOwnership }),
		},
		fileSystem,
		seams: {
			...seams,
			childProcess: fake.childProcess,
			mapCoverage: (options) => seams.mapCoverage({ ...options, fileSystem }),
			tsconfigReader: () => null,
		},
	});
	return { fake, run };
}

function reportedFile(
	result: Awaited<ReturnType<typeof runJestRobloxAsync>>,
	suffix: string,
): {
	b: Record<string, Array<number>>;
	branchMap: object;
	s: Record<string, number>;
	statementMap: Record<string, { start: { line: number } }>;
} {
	const files = result.coverage?.units[0]?.universe.files ?? {};
	const found = Object.entries(files).find(([filePath]) => filePath.endsWith(suffix));
	if (found === undefined) {
		throw new Error(`no report for ${suffix}; got ${Object.keys(files).join(", ")}`);
	}

	return found[1];
}

describe("coverage ownership", () => {
	it("should keep every native branch beside a map and report TypeScript at its source", async ({
		expect,
	}) => {
		expect.assertions(5);

		const { run } = startRun(createProject(), ownership());
		const result = await run;

		const native = reportedFile(result, "out/client/switch.luau");
		const typescript = reportedFile(result, "src/client/math.ts");

		expect(Object.keys(native.branchMap)).toHaveLength(4);
		expect(Object.values(native.b)).toStrictEqual([
			[2, 2],
			[0, 2],
			[1, 1],
			[1, 0],
		]);
		expect(
			Object.entries(typescript.statementMap)
				.filter(([, location]) => location.start.line === 2)
				.map(([id]) => typescript.s[id]),
		).toStrictEqual([3]);

		vi.spyOn(console, "error").mockImplementation(() => {});
		vi.spyOn(console, "log").mockImplementation(() => {});
		vi.spyOn(process.stderr, "write").mockReturnValue(true);
		vi.spyOn(process.stdout, "write").mockReturnValue(true);

		await expect(
			outputRunAsync({ dependencies: { fileSystem: createProject().fileSystem }, result }),
		).resolves.toBe(1);
		expect(Object.keys(result.coverage!.units[0]!.universe.files)).toHaveLength(2);
	});

	it("should report the native map's source without a declaration", async ({ expect }) => {
		expect.assertions(1);

		const { run } = startRun(createProject(), undefined);
		const result = await run;

		expect(
			Object.keys(result.coverage!.units[0]!.universe.files).some((filePath) => {
				return filePath.endsWith("src/client/switch.ts");
			}),
		).toBeTrue();
	});

	it("should warn about each unlisted file an incomplete declaration leaves to its map", async ({
		expect,
	}) => {
		expect.assertions(2);

		const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
		const { run } = startRun(createProject(), { ...ownership(), complete: false });
		const result = await run;

		expect(stderr.mock.calls.map(([text]) => String(text))).toContain(
			"Warning: coverageOwnership is incomplete; 1 file(s) it does not list are reported through the source map beside them:\n  out/client/switch.luau\n",
		);
		expect(
			Object.keys(result.coverage!.units[0]!.universe.files).some((filePath) => {
				return filePath.endsWith("src/client/switch.ts");
			}),
		).toBeTrue();
	});

	it("should fail a coverage run, and only a coverage run, on issues the declaration carries", async ({
		expect,
	}) => {
		expect.assertions(3);

		const issue = { path: "out/build.tsbuildinfo", reason: "not a version 3 build record" };
		const declaration = { complete: false, files: [], issues: [issue] };
		const { fake, run } = startRun(createProject(), declaration);

		await expect(run).rejects.toThrow(
			"coverageOwnership rejected 1 file(s):\n  out/build.tsbuildinfo: not a version 3 build record",
		);
		expect(fake.requests).toHaveLength(0);
		await expect(
			startRun(createProject(), declaration, { collectCoverage: false }).run,
		).resolves.toMatchObject({ coverage: undefined });
	});

	it("should refuse stale evidence before the run starts", async ({ expect }) => {
		expect.assertions(2);

		const { fake, run } = startRun(
			createProject({ [`${ROOT}/out/client/math.luau`]: "return nil\n" }),
			ownership(),
		);

		await expect(run).rejects.toThrow(
			"coverageOwnership rejected 1 file(s):\n  out/client/math.luau: stale Luau file: its bytes differ from the build",
		);
		expect(fake.requests).toHaveLength(0);
	});

	it("should re-instrument only the file whose map changed", async ({ expect }) => {
		expect.assertions(2);

		const project = createProject();
		await startRun(project, ownership()).run;

		const editedMap = mathMap("math.renamed.luau");
		project.volume.writeFileSync(`${ROOT}/out/client/math.luau.map`, editedMap);
		const writes = vi.spyOn(project.fileSystem, "writeFileSync");
		await startRun(project, ownership(editedMap)).run;

		const twins = writes.mock.calls
			.map(([filePath]) => posixPath(String(filePath)))
			.filter((filePath) => filePath.includes(".jest-roblox/coverage/out/client/"));

		expect(twins.some((filePath) => filePath.endsWith("/math.luau"))).toBeTrue();
		expect(twins.some((filePath) => filePath.endsWith("/switch.luau"))).toBeFalse();
	});
});
