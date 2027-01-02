import { createTestTemporaryDirectory } from "@isentinel/dev-vitest-utils/integration";

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { TestContext } from "vitest";
import { describe, it } from "vitest";

import { runTypecheckAsync } from "#src/api.ts";

const FIXTURE_DIR = path.resolve(
	import.meta.dirname,
	"..",
	"..",
	"fixtures",
	"typecheck-composite",
);

const MINIMUM_MANIFEST = createRequire(import.meta.url).resolve("typescript-minimum/package.json");

function copyFixture(onTestFinished: TestContext["onTestFinished"]): string {
	const directory = createTestTemporaryDirectory({
		onTestFinished,
		prefix: "typecheck-composite-",
	});
	fs.cpSync(FIXTURE_DIR, directory, { recursive: true });
	return directory;
}

function resolveOnlyTypescript(specifier: string): string {
	if (specifier === "typescript/package.json") {
		return MINIMUM_MANIFEST;
	}

	throw Object.assign(new Error(`Cannot find module '${specifier}'`), {
		code: "MODULE_NOT_FOUND",
	});
}

describe("typecheck with the oldest supported TypeScript", () => {
	it("should report a failing type test when a referenced project has an error", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		expect(JSON.parse(fs.readFileSync(MINIMUM_MANIFEST, "utf-8"))).toMatchObject({
			version: expect.stringMatching(/^5\.6\./u),
		});

		const rootDirectory = copyFixture(onTestFinished);
		const result = await runTypecheckAsync({
			files: [path.join(rootDirectory, "app", "point.test-d.ts")],
			ignoreSourceErrors: true,
			resolveModule: resolveOnlyTypescript,
			rootDir: rootDirectory,
			tsconfig: "app/tsconfig.json",
		});

		expect(
			result.testResults.flatMap((file) => {
				return file.testResults.map(({ status, title }) => ({ status, title }));
			}),
		).toStrictEqual([
			{ status: "passed", title: "should accept a number" },
			{ status: "failed", title: "should reject a string" },
		]);
	});
});
