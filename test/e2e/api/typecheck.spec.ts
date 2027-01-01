import * as fs from "node:fs";
import * as os from "node:os";
import path from "node:path";
import { describe, it, type TestContext } from "vitest";

import { runTypecheckAsync } from "#src/api.ts";

const FIXTURE_DIR = path.resolve(__dirname, "..", "..", "fixtures", "typecheck");
const CONFIG_ERROR_FIXTURE_DIR = path.resolve(
	__dirname,
	"..",
	"..",
	"fixtures",
	"typecheck-config-error",
);
const SOURCE_FIXTURE_DIR = path.resolve(__dirname, "..", "..", "fixtures", "typecheck-source");

const FAILING_TEST = 'it("fails", () => { const value: number = "text"; });';
const SPEC_GLOBALS = "declare function it(name: string, body: () => void): void;";

function createProject(
	onTestFinished: TestContext["onTestFinished"],
	files: Record<string, JSONObject | string>,
): string {
	const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "typecheck-project-")));
	onTestFinished(() => {
		fs.rmSync(directory, { force: true, recursive: true });
	});
	const contents: typeof files = { "globals.d.ts": SPEC_GLOBALS, ...files };
	for (const [name, content] of Object.entries(contents)) {
		const filePath = path.join(directory, name);
		fs.mkdirSync(path.dirname(filePath), { recursive: true });
		fs.writeFileSync(filePath, typeof content === "string" ? content : JSON.stringify(content));
	}

	return directory;
}

describe("typecheck integration", () => {
	it("should pass all tests when file has no type errors", async ({ expect }) => {
		expect.assertions(4);

		const result = await runTypecheckAsync({
			files: [path.join(FIXTURE_DIR, "passing.test-d.ts")],
			ignoreSourceErrors: true,
			rootDir: FIXTURE_DIR,
			tsconfig: "tsconfig.json",
		});

		expect(result.success).toBeTrue();
		expect(result.numPassedTests).toBe(2);
		expect(result.numFailedTests).toBe(0);
		expect(result.testResults[0]!.testFilePath).toContain("passing.test-d.ts");
	});

	it("should fail the test containing a type error", async ({ expect }) => {
		expect.assertions(5);

		const result = await runTypecheckAsync({
			files: [path.join(FIXTURE_DIR, "failing.test-d.ts")],
			rootDir: FIXTURE_DIR,
			tsconfig: "tsconfig.json",
		});

		expect(result.success).toBeFalse();
		expect(result.numFailedTests).toBe(1);
		expect(result.numPassedTests).toBe(1);

		const failedTest = result.testResults[0]!.testResults.find((tc) => tc.status === "failed");

		expect(failedTest!.title).toBe("should reject string as number");
		expect(failedTest!.failureMessages[0]).toContain("TS2322");
	});

	it("should handle mixed files with passing and failing", async ({ expect }) => {
		expect.assertions(3);

		const result = await runTypecheckAsync({
			files: [
				path.join(FIXTURE_DIR, "passing.test-d.ts"),
				path.join(FIXTURE_DIR, "failing.test-d.ts"),
			],
			rootDir: FIXTURE_DIR,
			tsconfig: "tsconfig.json",
		});

		expect(result.success).toBeFalse();
		expect(result.numPassedTests).toBe(3);
		expect(result.numFailedTests).toBe(1);
	});

	it("should fail only the test with the error when two suites use its name", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const rootDirectory = createProject(onTestFinished, {
			"a.spec-d.ts": `
declare function describe(name: string, body: () => void): void;
describe("first", () => { it("adds", () => { const value: number = 1; }); });
describe("second", () => { it("adds", () => { const value: number = "text"; }); });`,
			"tsconfig.json": { compilerOptions: { noEmit: true, strict: true, types: [] } },
		});
		const result = await runTypecheckAsync({
			files: [path.join(rootDirectory, "a.spec-d.ts")],
			rootDir: rootDirectory,
		});

		expect(
			result.testResults[0]!.testResults.map(({ fullName, status }) => [fullName, status]),
		).toStrictEqual([
			["first > adds", "passed"],
			["second > adds", "failed"],
		]);
	});

	it("should report a skipped test as pending and still fail for its type error", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const rootDirectory = createProject(onTestFinished, {
			"a.spec-d.ts": `
declare const test: { skip(name: string, body: () => void): void; todo(name: string): void };
test.skip("skips", () => { const value: number = "text"; });
test.todo("waits");`,
			"tsconfig.json": { compilerOptions: { noEmit: true, strict: true, types: [] } },
		});

		await expect(
			runTypecheckAsync({
				files: [path.join(rootDirectory, "a.spec-d.ts")],
				rootDir: rootDirectory,
			}),
		).resolves.toMatchObject({
			numFailedTests: 1,
			numPassedTests: 0,
			numPendingTests: 1,
			numTodoTests: 1,
			success: false,
		});
	});

	it("should report the error of an it.each test on that test", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const rootDirectory = createProject(onTestFinished, {
			"a.spec-d.ts": `
declare const test: { each(rows: Array<number>): (name: string, body: () => void) => void };
test.each([1, 2])("adds", () => { const value: number = "text"; });`,
			"tsconfig.json": { compilerOptions: { noEmit: true, strict: true, types: [] } },
		});
		const result = await runTypecheckAsync({
			files: [path.join(rootDirectory, "a.spec-d.ts")],
			rootDir: rootDirectory,
		});

		expect(
			result.testResults[0]!.testResults.map(({ status, title }) => [title, status]),
		).toStrictEqual([["adds", "failed"]]);
	});

	it("should fail the run when a non-test source file has a type error", async ({ expect }) => {
		expect.assertions(3);

		const result = await runTypecheckAsync({
			files: [path.join(SOURCE_FIXTURE_DIR, "clean.test-d.ts")],
			rootDir: SOURCE_FIXTURE_DIR,
			tsconfig: "tsconfig.json",
		});

		const sourceResult = result.testResults.find((file) => {
			return file.testFilePath.includes("source.ts");
		});

		expect(result.success).toBeFalse();
		expect(sourceResult).toBeDefined();
		expect(sourceResult!.testResults[0]!.failureMessages[0]).toContain("TS2322");
	});

	it.for([
		{
			code: "TS5058",
			fixture: FIXTURE_DIR,
			reason: "the tsconfig does not exist",
			tsconfig: "tsconfig.missing.json",
		},
		{
			code: "TS5023",
			fixture: CONFIG_ERROR_FIXTURE_DIR,
			reason: "the tsconfig has an invalid option",
			tsconfig: "tsconfig.json",
		},
	])(
		"should fail with $code when $reason and ignoreSourceErrors is true",
		async ({ code, fixture, tsconfig }, { expect }) => {
			expect.assertions(2);

			const result = await runTypecheckAsync({
				files: [path.join(FIXTURE_DIR, "passing.test-d.ts")],
				ignoreSourceErrors: true,
				rootDir: fixture,
				tsconfig,
			});

			const configResult = result.testResults.find((file) => file.testFilePath === tsconfig);

			expect(result.success).toBeFalse();
			expect(configResult!.testResults[0]!.failureMessages[0]).toContain(code);
		},
	);

	it("should suppress non-test source file errors when ignoreSourceErrors is true", async ({
		expect,
	}) => {
		expect.assertions(2);

		const result = await runTypecheckAsync({
			files: [path.join(SOURCE_FIXTURE_DIR, "clean.test-d.ts")],
			ignoreSourceErrors: true,
			rootDir: SOURCE_FIXTURE_DIR,
			tsconfig: "tsconfig.json",
		});

		expect(result.success).toBeTrue();
		expect(result.numPassedTests).toBe(1);
	});

	it.for([
		["TS1134", "broken.ts", "export const = ;"],
		["TS1121", "octal.ts", "export const mode = 010;"],
		["TS8010", "typed.js", "export const value: number = 1;"],
	] as const)(
		"should fail with %s when a syntax error in %s stops the type check",
		async ([code, fileName, source], { expect, onTestFinished }) => {
			expect.assertions(2);

			const rootDirectory = createProject(onTestFinished, {
				"a.spec-d.ts": FAILING_TEST,
				[fileName]: source,
				"tsconfig.json": {
					compilerOptions: { allowJs: true, noEmit: true, strict: true, types: [] },
				},
			});
			const result = await runTypecheckAsync({
				files: [path.join(rootDirectory, "a.spec-d.ts")],
				ignoreSourceErrors: true,
				rootDir: rootDirectory,
			});

			const sourceResult = result.testResults.find((file) => file.testFilePath === fileName);

			expect(result.success).toBeFalse();
			expect(sourceResult!.testResults[0]!.failureMessages[0]).toContain(code);
		},
	);

	it("should hide a grammar error that lets the type check run", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const rootDirectory = createProject(onTestFinished, {
			"a.spec-d.ts": FAILING_TEST,
			"source.ts": "export function load() { await undefined; }",
			"tsconfig.json": { compilerOptions: { noEmit: true, strict: true, types: [] } },
		});
		const result = await runTypecheckAsync({
			files: [path.join(rootDirectory, "a.spec-d.ts")],
			ignoreSourceErrors: true,
			rootDir: rootDirectory,
		});

		expect(
			result.testResults.map(({ numFailingTests, testFilePath }) => {
				return [testFilePath, numFailingTests];
			}),
		).toStrictEqual([["a.spec-d.ts", 1]]);
	});

	it.for([false, true])(
		"should check the types when noCheck is true and composite is %s",
		async (composite, { expect, onTestFinished }) => {
			expect.assertions(1);

			const compilerOptions = {
				composite,
				noCheck: true,
				outDir: "dist",
				strict: true,
				types: [],
			};
			const rootDirectory = createProject(onTestFinished, {
				"a.spec-d.ts": FAILING_TEST,
				"tsconfig.json": { compilerOptions },
			});

			await expect(
				runTypecheckAsync({
					files: [path.join(rootDirectory, "a.spec-d.ts")],
					rootDir: rootDirectory,
				}),
			).resolves.toMatchObject({ numFailedTests: 1, success: false });
		},
	);

	it("should reject and name a type test that the tsconfig does not include", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const rootDirectory = createProject(onTestFinished, {
			"src/index.ts": "export {};",
			"test/a.spec-d.ts": FAILING_TEST,
			"tsconfig.json": {
				compilerOptions: { noEmit: true, strict: true, types: [] },
				include: ["src"],
			},
		});

		await expect(
			runTypecheckAsync({
				files: [path.join(rootDirectory, "test", "a.spec-d.ts")],
				rootDir: rootDirectory,
			}),
		).rejects.toThrow("test/a.spec-d.ts");
	});

	it("should find a type test in a referenced project that is up to date", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const compilerOptions = { composite: true, outDir: "dist", strict: true, types: [] };
		const rootDirectory = createProject(onTestFinished, {
			"app/index.ts": "export {};",
			"app/tsconfig.json": { compilerOptions, references: [{ path: "../lib" }] },
			"lib/a.spec-d.ts": 'it("passes", () => { const value: number = 1; });',
			"lib/globals.d.ts": SPEC_GLOBALS,
			"lib/tsconfig.json": { compilerOptions },
		});
		async function checkProjectAsync() {
			return runTypecheckAsync({
				files: [path.join(rootDirectory, "lib", "a.spec-d.ts")],
				rootDir: rootDirectory,
				tsconfig: "app/tsconfig.json",
			});
		}

		await expect(checkProjectAsync()).resolves.toMatchObject({ success: true });
		await expect(checkProjectAsync()).resolves.toMatchObject({ success: true });
	});
});
