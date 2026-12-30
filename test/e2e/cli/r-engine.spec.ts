import { type } from "arktype";
import { readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { assert, describe, it } from "vitest";

import { runCliAsync } from "#test/helpers/e2e/helpers.ts";
import { CONFIG, createSandbox, includeAllRengineSpecs } from "#test/helpers/e2e/r-engine.ts";

const retryResult = type({
	testResults: type({
		testResults: type({ fullName: "string", status: "string" }).array(),
	}).array(),
});

function retrySpec(imports: string, isImmediate: boolean): string {
	return `${imports}
_jest_globals.jest.retryTimes(1, { retryImmediately = ${String(isImmediate)} })
local attempts = 0
describe("retry", function()
	it("passes on its second attempt", function()
		attempts += 1
		expect(attempts).toBe(2)
	end)
	it("runs beside it", function() end)
end)
`;
}

async function runProjectAsync(project: string, timeoutMs: number) {
	const cwd = createSandbox(timeoutMs);
	const result = await runCliAsync(
		[
			"--backend",
			"r-engine",
			"--config",
			CONFIG,
			"--project",
			project,
			"--gameOutput",
			"game-logs.txt",
		],
		{
			cwd,
			timeoutMs,
		},
	);
	return { ...result, cwd, output: `stderr: ${result.stderr}\nstdout: ${result.stdout}` };
}

describe("r-engine backend", () => {
	it("should pass a test that jest.retryTimes reruns after its first attempt fails", async ({
		expect,
		task,
	}) => {
		expect.assertions(2);

		const cwd = createSandbox(task.timeout);
		const imports = includeAllRengineSpecs(cwd);

		writeFileSync(path.join(cwd, "out/r-engine/gap.spec.luau"), retrySpec(imports, true));
		writeFileSync(path.join(cwd, "src/r-engine/retry.spec.ts"), "");
		writeFileSync(path.join(cwd, "out/r-engine/retry.spec.luau"), retrySpec(imports, false));
		const result = await runCliAsync(
			[
				"--backend",
				"r-engine",
				"--config",
				CONFIG,
				"--project",
				"live-place-r-engine",
				"--testPathPattern",
				"(gap|retry)\\.spec",
				"--outputFile",
				"results.json",
			],
			{ cwd, timeoutMs: task.timeout },
		);

		expect(result.exitCode, result.stderr + result.stdout).toBe(0);
		expect(
			retryResult
				.assert(JSON.parse(readFileSync(path.join(cwd, "results.json"), "utf8")))
				.testResults.map((file) => {
					return file.testResults.map((test) => [test.fullName, test.status]);
				}),
		).toStrictEqual(
			[true, false].map(() => {
				return [
					["retry passes on its second attempt", "passed"],
					["retry runs beside it", "passed"],
				];
			}),
		);
	});

	it("should pass a project whose tests r-engine emulates", async ({ expect, task }) => {
		expect.assertions(2);

		const result = await runProjectAsync("live-place-shared", task.timeout);

		expect(result.exitCode, result.output).toBe(0);
		expect(result.stdout, result.output).toMatch(/Tests {2}\d+ passed/);
	});

	it("should write an lcov report mapped to the TypeScript source", async ({ expect, task }) => {
		expect.assertions(2);

		const sandbox = createSandbox(task.timeout);
		const result = await runCliAsync(
			[
				"--backend",
				"r-engine",
				"--config",
				CONFIG,
				"--project",
				"live-place-shared",
				"--coverage",
			],
			{ cwd: sandbox, timeoutMs: task.timeout },
		);

		expect(result.exitCode, `${result.stderr}\n${result.stdout}`).toBe(0);

		const lcov = readFileSync(path.join(sandbox, "coverage/lcov.info"), "utf-8");
		const example = lcov.split("end_of_record").find((record) => {
			return /SF:[^\n]*src[/\\]shared[/\\]example\.ts\n/.test(record);
		});

		assert(example !== undefined, lcov);

		expect(example).toContain("\nDA:2,1\n");
	});

	it("should block only the test that calls the member Jest probes at load", async ({
		expect,
		task,
	}) => {
		expect.assertions(2);

		const cwd = createSandbox(task.timeout);
		const imports = includeAllRengineSpecs(cwd);
		writeFileSync(
			path.join(cwd, "out/r-engine/gap.spec.luau"),
			`${imports}
it("resolves a module path", function()
	pcall(function() return game:GetService("ScriptService"):ResolveModulePath(script, "@self") end)
end)
it("runs beside it", function() end)
`,
		);
		const result = await runCliAsync(
			[
				"--backend",
				"r-engine",
				"--config",
				CONFIG,
				"--project",
				"live-place-r-engine",
				"--testPathPattern",
				"gap\\.spec",
			],
			{ cwd, timeoutMs: task.timeout },
		);

		expect(result.exitCode, result.stderr + result.stdout).toBe(1);
		expect(result.stderr).toContain(
			[
				"Blocked (1):",
				"  src/r-engine/gap.spec.ts > resolves a module path",
				"    ScriptService.ResolveModulePath  1 raise",
				"",
			].join("\n"),
		);
	});

	it("should block tests that reach an unemulated member even when they catch the error", async ({
		expect,
		task,
	}) => {
		expect.assertions(7);

		const result = await runProjectAsync("live-place-r-engine", task.timeout);

		expect(result.exitCode, result.output).toBe(1);
		expect(result.stderr, result.output).toContain(
			[
				"Blocked (2):",
				"  src/r-engine/gap.spec.ts > r-engine gap reads a member r-engine does not emulate",
				"    Stats.GetTotalMemoryUsageMb  1 raise",
				"  src/r-engine/gap.spec.ts > r-engine gap catches the error from an unemulated member",
				"    Stats.GetTotalMemoryUsageMb  1 raise",
			].join("\n"),
		);
		expect(result.stderr).not.toContain("runs beside the gap");
		expect(result.output).not.toContain("@@jest-roblox-test-progress@@");

		const gameOutput = readFileSync(path.join(result.cwd, "game-logs.txt"), "utf-8");

		expect(gameOutput).toContain("r-engine game log probe");
		expect(gameOutput).not.toContain("@@jest-roblox-test-progress@@");
		expect(result.stderr, result.output).toMatch(
			/raise\nr-engine \d+\.\d+\.\d+ does not emulate these members\. Update r-engine, or report them at https:\/\/github\.com\/Anime-Vanguards\/r-engine\/issues\/new\/choose\.\n/,
		);
	});
});
