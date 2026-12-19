import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import {
	type CoverageOwnership,
	DEFAULT_CONFIG,
	runJestRobloxAsync,
} from "@isentinel/jest-roblox/api";

import { type } from "arktype";
import { createHash } from "node:crypto";
import * as path from "node:path";
import process from "node:process";
import { describe, it, vi } from "vitest";

import { outputRunAsync } from "#src/output/output.ts";
import { nodeRunSeams } from "#src/run/seams.ts";
import robloxTsAuthoredLuau from "#test/fixtures/authored-coverage/roblox-ts/authored.luau";
import robloxTsAuthoredMap from "#test/fixtures/authored-coverage/roblox-ts/authored.luau.map";
import robloxTsErasedLuau from "#test/fixtures/authored-coverage/roblox-ts/erased.luau";
import robloxTsErasedMap from "#test/fixtures/authored-coverage/roblox-ts/erased.luau.map";
import sloptorAuthoredLuau from "#test/fixtures/authored-coverage/sloptor/authored.luau";
import sloptorAuthoredMap from "#test/fixtures/authored-coverage/sloptor/authored.luau.map";
import sloptorErasedLuau from "#test/fixtures/authored-coverage/sloptor/erased.luau";
import sloptorErasedMap from "#test/fixtures/authored-coverage/sloptor/erased.luau.map";
import { createFakeRengine } from "#test/helpers/integration/fake-r-engine.ts";
import { posixPath } from "#test/helpers/posix-path.ts";

const ROOT = "/project";
const KEY_ROOT = posixPath(path.resolve(ROOT));

const COMPILED = {
	"roblox-ts": {
		authored: { luau: robloxTsAuthoredLuau, map: robloxTsAuthoredMap },
		erased: { luau: robloxTsErasedLuau, map: robloxTsErasedMap },
	},
	"sloptor": {
		authored: { luau: sloptorAuthoredLuau, map: sloptorAuthoredMap },
		erased: { luau: sloptorErasedLuau, map: sloptorErasedMap },
	},
};

type Compiler = keyof typeof COMPILED;
type FixtureName = keyof (typeof COMPILED)[Compiler];

const COMPILERS = ["sloptor", "roblox-ts"] as const satisfies ReadonlyArray<Compiler>;

const AUTHORED_STATEMENTS = 27;
const AUTHORED_FUNCTIONS = 11;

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
			testFilePath: "ReplicatedStorage/client/authored.spec",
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

interface Hits {
	f: Array<number>;
	s: Array<number>;
}

function sha256(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

const sourceMap = type("string.json.parse").to({ sourcesContent: ["string"] });

function embeddedSource(map: string): string {
	return sourceMap.assert(map).sourcesContent[0];
}

function createProject(compiler: Compiler, name: FixtureName) {
	const { luau, map } = COMPILED[compiler][name];
	const memory = createMemoryFileSystem({
		[`${ROOT}/default.project.json`]: JSON.stringify({
			name: "test",
			tree: {
				$className: "DataModel",
				ReplicatedStorage: { client: { $path: "out" } },
			},
		}),
		[`${ROOT}/out/${name}.luau.map`]: map,
		[`${ROOT}/out/${name}.luau`]: luau,
		[`${ROOT}/out/${name}.spec.luau`]: "",
		[`${ROOT}/src/${name}.spec.ts`]: "",
		[`${ROOT}/src/${name}.ts`]: embeddedSource(map),
	});
	const ownership = {
		complete: true,
		files: [
			{
				origin: "generated",
				path: `out/${name}.luau`,
				sha256: sha256(luau),
				source: { path: `src/${name}.ts`, sha256: sha256(embeddedSource(map)) },
				sourceMap: { path: `out/${name}.luau.map`, sha256: sha256(map) },
			},
		],
	} satisfies CoverageOwnership;
	return { ...memory, ownership };
}

function startRun(
	project: ReturnType<typeof createProject>,
	{ hits, threshold }: { hits: Hits; threshold?: number },
) {
	const seams = nodeRunSeams();
	const fake = createFakeRengine({
		jobs: [
			{
				jestOutput: JSON.stringify({
					runner: { coverage: { [`${KEY_ROOT}/out/authored.luau`]: hits } },
					success: true,
					value: JEST_RESULT,
				}),
			},
		],
		version: "r-engine 0.30.0",
		writeFile: (filePath, contents) => {
			project.fileSystem.writeFileSync(filePath, contents);
		},
	});
	const run = runJestRobloxAsync({
		cli: {},
		config: {
			...structuredClone(DEFAULT_CONFIG),
			backend: "r-engine",
			collectCoverage: true,
			coverageOwnership: project.ownership,
			coverageReporters: [],
			coverageThreshold: threshold === undefined ? {} : { statements: threshold },
			luauRoots: ["out"],
			rojoProject: `${KEY_ROOT}/default.project.json`,
			rootDir: KEY_ROOT,
			testMatch: ["**/*.spec.ts"],
		},
		fileSystem: project.fileSystem,
		seams: {
			...seams,
			childProcess: fake.childProcess,
			mapCoverage: (options) => {
				return seams.mapCoverage({ ...options, fileSystem: project.fileSystem });
			},
			tsconfigReader: () => null,
		},
	});
	return { fake, run };
}

function reportedSource(result: Awaited<ReturnType<typeof runJestRobloxAsync>>) {
	const { files } = result.coverage!.units[0]!.universe;
	return { file: files[`${KEY_ROOT}/src/authored.ts`]!, paths: Object.keys(files) };
}

function allHit(): Hits {
	return {
		f: Array.from<number>({ length: AUTHORED_FUNCTIONS }).fill(1),
		s: Array.from<number>({ length: AUTHORED_STATEMENTS }).fill(1),
	};
}

function silenceOutput(): void {
	vi.spyOn(console, "error").mockImplementation(() => {});
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(process.stderr, "write").mockReturnValue(true);
	vi.spyOn(process.stdout, "write").mockReturnValue(true);
}

describe("authored coverage", () => {
	it.for(COMPILERS)(
		"should report each authored item of %s output at its TypeScript range",
		async (compiler, { expect }) => {
			expect.assertions(5);

			const hits = allHit();
			hits.s[0] = 3;
			hits.f[0] = 3;
			const result = await startRun(createProject(compiler, "authored"), { hits }).run;
			const { file, paths } = reportedSource(result);

			expect(paths).toStrictEqual([`${KEY_ROOT}/src/authored.ts`]);
			expect(Object.keys(file.statementMap)).toHaveLength(AUTHORED_STATEMENTS);
			expect(Object.keys(file.fnMap)).toHaveLength(AUTHORED_FUNCTIONS);
			expect(file.statementMap["0"]).toStrictEqual({
				end: { column: 23, line: 2 },
				start: { column: 1, line: 2 },
			});
			expect([file.s["0"], file.f["0"]]).toStrictEqual([3, 3]);
		},
	);

	it("should keep an unexecuted authored statement at zero and fail its threshold", async ({
		expect,
	}) => {
		expect.assertions(3);

		const hits = allHit();
		hits.s[2] = 0;
		const project = createProject("sloptor", "authored");
		const result = await startRun(project, { hits, threshold: 100 }).run;
		const { file } = reportedSource(result);

		expect(file.s["2"]).toBe(0);
		expect(Object.values(file.s).filter((count) => count === 0)).toHaveLength(1);

		silenceOutput();

		await expect(
			outputRunAsync({ dependencies: { fileSystem: project.fileSystem }, result }),
		).resolves.toBe(1);
	});

	it.for(COMPILERS)(
		"should refuse %s output with an erased declarator before the run starts",
		async (compiler, { expect }) => {
			expect.assertions(2);

			const { fake, run } = startRun(createProject(compiler, "erased"), { hits: allHit() });

			await expect(run).rejects.toThrow(
				`Authored coverage cannot count 1 item(s):\n  ${KEY_ROOT}/src/erased.ts:2:8 VariableDeclarator: no emitted Luau statement starts it`,
			);
			expect(fake.requests).toHaveLength(0);
		},
	);

	it("should reuse the instrumented twin when nothing changed", async ({ expect }) => {
		expect.assertions(1);

		const project = createProject("sloptor", "authored");
		await startRun(project, { hits: allHit() }).run;
		const writes = vi.spyOn(project.fileSystem, "writeFileSync");
		await startRun(project, { hits: allHit() }).run;

		expect(
			writes.mock.calls
				.map(([filePath]) => posixPath(String(filePath)))
				.filter((filePath) => filePath.endsWith(".jest-roblox/coverage/out/authored.luau")),
		).toStrictEqual([]);
	});
});
