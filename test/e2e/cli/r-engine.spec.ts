import { type } from "arktype";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { assert, describe, it } from "vitest";

import { formatResult, loadConfig, runJestRobloxAsync } from "#src/api.ts";
import { createFixtureSandbox, rojoOnPath, runCliAsync } from "#test/helpers/e2e/helpers.ts";
import { writeRbxtsJsProject } from "#test/helpers/e2e/rbxts-js-project.ts";

const LIVE_FIXTURE_PATH = path.resolve(__dirname, "../fixtures/live-place");
const CONFIG = "jest.r-engine.config.ts";
const CI_CONFIG = "jest.r-engine-ci.config.ts";
const hostTimeResult = type({
	testResults: type({
		hostMs: "number",
		testResults: type({ hostMs: "number" }).array(),
	}).array(),
});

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

function resolveRenginePath(timeout: number): string {
	return execFileSync("mise", ["which", "r-engine"], {
		cwd: path.resolve(__dirname, "../../.."),
		encoding: "utf-8",
		timeout,
		windowsHide: true,
	}).trim();
}

function createSandbox(timeout: number): string {
	const sandbox = createFixtureSandbox(LIVE_FIXTURE_PATH);
	writeRbxtsJsProject(sandbox);
	const configPath = path.join(sandbox, CONFIG);
	const source = readFileSync(configPath, "utf-8");
	writeFileSync(
		configPath,
		source.replace('backend: "r-engine",', () => {
			return `backend: "r-engine",\n\trEnginePath: ${JSON.stringify(resolveRenginePath(timeout))},`;
		}),
	);
	return sandbox;
}

function includeAllRengineSpecs(cwd: string): string {
	const configPath = path.join(cwd, CONFIG);
	const config = readFileSync(configPath, "utf8");
	writeFileSync(
		configPath,
		config.replace('"src/r-engine/gap.spec.ts"', '"src/r-engine/*.spec.ts"'),
	);
	const fixture = readFileSync(path.join(cwd, "out/r-engine/gap.spec.luau"), "utf8");
	return fixture.slice(0, fixture.indexOf('describe("r-engine gap"'));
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
	it.skipIf(!rojoOnPath())(
		"should report host time for a non-yielding computation and a simulated wait",
		async ({ expect, task }) => {
			expect.assertions(5);

			const cwd = createSandbox(task.timeout);
			const imports = includeAllRengineSpecs(cwd);
			writeFileSync(
				path.join(cwd, "out/r-engine/gap.spec.luau"),
				`${imports}
it("computes without yielding", function()
	local sum = 0
	for index = 1, 20000000 do
		sum += math.sin(index)
	end
	expect(sum).toBeLessThan(2)
end)
`,
			);
			writeFileSync(path.join(cwd, "src/r-engine/waiting.spec.ts"), "");
			writeFileSync(
				path.join(cwd, "out/r-engine/waiting.spec.luau"),
				`${imports}
it("waits five simulated seconds", function()
	task.wait(5)
end, 10000)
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
					"--workers",
					"1",
					"--testPathPattern",
					"(gap|waiting)\\.spec",
					"--outputFile",
					"results.json",
				],
				{ cwd, timeoutMs: task.timeout },
			);
			const output = result.stderr + result.stdout;

			expect(result.exitCode, output).toBe(0);

			const { testResults } = hostTimeResult.assert(
				JSON.parse(readFileSync(path.join(cwd, "results.json"), "utf8")),
			);
			const [computing, waiting] = testResults;
			assert(computing !== undefined && waiting !== undefined);

			expect(computing.hostMs).toBeGreaterThan(waiting.hostMs);
			expect(computing.testResults[0]!.hostMs).toBeLessThanOrEqual(computing.hostMs);
			expect(waiting.hostMs).toBeLessThan(2500);
			expect(waiting.testResults[0]!.hostMs).toBeLessThanOrEqual(waiting.hostMs);
		},
	);

	it.skipIf(!rojoOnPath())(
		"should pass a test that jest.retryTimes reruns after its first attempt fails",
		async ({ expect, task }) => {
			expect.assertions(2);

			const cwd = createSandbox(task.timeout);
			const imports = includeAllRengineSpecs(cwd);

			writeFileSync(path.join(cwd, "out/r-engine/gap.spec.luau"), retrySpec(imports, true));
			writeFileSync(path.join(cwd, "src/r-engine/retry.spec.ts"), "");
			writeFileSync(
				path.join(cwd, "out/r-engine/retry.spec.luau"),
				retrySpec(imports, false),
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
		},
	);

	it.skipIf(!rojoOnPath())(
		"should report measured file work on a shared clock across two workers",
		async ({ expect, task }) => {
			expect.assertions(11);

			const cwd = createSandbox(task.timeout);
			const imports = includeAllRengineSpecs(cwd);
			for (const file of ["gap", "second", "third"]) {
				writeFileSync(path.join(cwd, `src/r-engine/${file}.spec.ts`), "");
				writeFileSync(
					path.join(cwd, `out/r-engine/${file}.spec.luau`),
					`${imports}
it("computes in a file group", function()
	local sum = 0
	for index = 1, 20000000 do
		sum += math.sin(index)
	end
	expect(sum).toBeLessThan(2)
end)
`,
				);
			}

			const run = await runJestRobloxAsync({
				cli: { fileWorkers: 2, isolate: true, project: ["live-place-r-engine"] },
				config: await loadConfig({ configPath: CONFIG, cwd }),
				timingReport: false,
			});
			const [project] = run.projectResults;
			assert(project !== undefined, run.validationMessage);
			const { exitCode, result, timing } = project.result;
			const { items } = timing;

			expect(exitCode).toBe(0);
			expect(timing.slots).toBe(2);
			expect(items).toHaveLength(3);

			assert(items !== undefined);
			const groups = items.map(({ fileIntervals }) => {
				assert(fileIntervals !== undefined, "Every File Group must report its intervals");
				return fileIntervals;
			});

			expect(groups.map((group) => group.length)).toStrictEqual([1, 1, 1]);

			const intervals = groups.flat().sort((left, right) => left.startMs - right.startMs);
			const [first, second, third] = intervals;
			assert(first !== undefined && second !== undefined && third !== undefined);

			expect(intervals.every(({ endMs, startMs }) => endMs > startMs)).toBe(true);
			expect(second.startMs).toBeLessThan(first.endMs);
			expect(third.startMs).toBeGreaterThanOrEqual(Math.min(first.endMs, second.endMs));

			const output = formatResult({
				options: { color: false, rootDir: cwd, verbose: false, version: "" },
				result,
				timing,
			});

			expect(output).toMatch(/Test Files\s+3 passed/);

			const duration = /Duration\s+(\d+)ms \(([^\n]+)\)/.exec(output);
			assert(duration !== null, output);
			const parts = Object.fromEntries(
				duration[2]!.matchAll(/(\w+) (\d+)ms/g).map(([, name, ms]) => {
					return [name!, Number(ms)] as const;
				}),
			);
			const { files: filesMs, setup: setupMs = 0, startup: startupMs } = parts;
			assert(filesMs !== undefined && startupMs !== undefined, output);

			const firstPairOverlap = Math.min(first.endMs, second.endMs) - second.startMs;
			const secondPairOverlap = Math.max(
				0,
				Math.min(Math.max(first.endMs, second.endMs), third.endMs) - third.startMs,
			);
			const totalFileMs = intervals.reduce((sum, { endMs, startMs }) => {
				return sum + endMs - startMs;
			}, 0);

			expect(filesMs).toBe(Math.round(totalFileMs - firstPairOverlap - secondPairOverlap));
			expect(startupMs + setupMs + filesMs).toBe(Math.round(timing.executionMs));
			expect(Object.values(parts).reduce((sum, ms) => sum + ms, 0)).toBe(Number(duration[1]));
		},
	);

	it.skipIf(!rojoOnPath()).for([
		{ env: {}, projectTimeout: "projectTimeout: 2000,", stop: "wall-clock cap" },
		{ env: { R_ENGINE_SCRIPT_TIMEOUT: "0.5" }, projectTimeout: "", stop: "script timeout" },
	])(
		"should report a non-yielding test stopped by the $stop beside a passing file",
		async ({ env, projectTimeout }, { expect, task }) => {
			expect.assertions(3);

			const cwd = createSandbox(task.timeout);
			const configPath = path.join(cwd, CONFIG);
			const source = readFileSync(configPath, "utf8");
			writeFileSync(
				configPath,
				source
					.replace('"src/r-engine/gap.spec.ts"', '"src/r-engine/*.spec.ts"')
					.replace(
						'displayName: "live-place-r-engine",',
						() => `displayName: "live-place-r-engine",\n${projectTimeout}`,
					),
			);
			const fixturePath = path.join(cwd, "out/r-engine/gap.spec.luau");
			const fixture = readFileSync(fixturePath, "utf8");
			const imports = fixture.slice(0, fixture.indexOf('describe("r-engine gap"'));
			writeFileSync(path.join(cwd, "src/r-engine/passing.spec.ts"), "");
			writeFileSync(
				path.join(cwd, "out/r-engine/passing.spec.luau"),
				`${imports}
it("passes beside the timeout", function()
	expect(true).toBe(true)
end)
`,
			);
			writeFileSync(
				fixturePath,
				`${imports}
it("spins forever", function()
	while true do end
end)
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
					"--isolate",
					"--workers",
					"2",
				],
				{ cwd, env, timeoutMs: task.timeout },
			);
			const output = result.stderr + result.stdout;

			expect(result.exitCode, output).toBe(1);
			expect(output).toContain(
				"Last seen: ServerScriptService/PkgREngine/gap.spec > spins forever",
			);
			expect(output).toMatch(/Tests[^\n]*1 passed/);
		},
	);

	it.skipIf(!rojoOnPath())(
		"should give a queued file group only the remaining project budget",
		async ({ expect, task }) => {
			expect.assertions(3);

			const cwd = createSandbox(task.timeout);
			const configPath = path.join(cwd, CONFIG);
			const config = readFileSync(configPath, "utf8");
			const project = 'displayName: "live-place-r-engine",';
			assert(config.includes(project), "The fixture config must declare live-place-r-engine");
			writeFileSync(
				configPath,
				config
					.replace(project, () => `${project}\nprojectTimeout: 5000,`)
					.replace('"src/r-engine/gap.spec.ts"', '"src/r-engine/*.spec.ts"'),
			);
			const first = path.join(cwd, "out/r-engine/gap.spec.luau");
			const fixture = readFileSync(first, "utf8");
			const imports = fixture.slice(0, fixture.indexOf('describe("r-engine gap"'));
			writeFileSync(
				first,
				`${imports}
it("spends the budget", function()
	local sum = 0
	while true do
		for index = 1, 100000 do
			sum += math.sin(index)
		end
		task.wait()
	end
end, 10000000)
`,
			);
			writeFileSync(path.join(cwd, "src/r-engine/queued.spec.ts"), "");
			writeFileSync(
				path.join(cwd, "out/r-engine/queued.spec.luau"),
				`${imports}\nit("runs if given a fresh budget", function() end)\n`,
			);

			const result = await runCliAsync(
				[
					"--backend",
					"r-engine",
					"--config",
					CONFIG,
					"--project",
					"live-place-r-engine",
					"--isolate",
					"--workers",
					"1",
				],
				{ cwd, timeoutMs: task.timeout },
			);
			const output = result.stderr + result.stdout;

			expect(result.exitCode, output).toBe(1);
			expect(output).toContain(
				"Last seen: ServerScriptService/PkgREngine/gap.spec > spends the budget",
			);
			expect(output).toContain(
				"Timed out before ServerScriptService/PkgREngine/queued.spec started",
			);
		},
	);

	it.skipIf(!rojoOnPath())(
		"should match a stored snapshot, reject a new snapshot in CI, and write snapshots with -u",
		async ({ expect, task }) => {
			expect.assertions(14);

			const cwd = createSandbox(task.timeout);
			const args = [
				"--backend",
				"r-engine",
				"--project",
				"live-place-snapshots",
				"--isolate",
			];
			const options = { cwd, timeoutMs: task.timeout };
			const sourceSnapshots = path.join(cwd, "src/r-engine/snapshots/__snapshots__");
			const outputSnapshots = path.join(cwd, "out/r-engine/snapshots/__snapshots__");
			const sourceExisting = path.join(sourceSnapshots, "existing.spec.snap.luau");
			const outputExisting = path.join(outputSnapshots, "existing.spec.snap.luau");
			const sourceNew = path.join(sourceSnapshots, "new.spec.snap.luau");
			const outputNew = path.join(outputSnapshots, "new.spec.snap.luau");
			const original = readFileSync(sourceExisting, "utf8");

			const initial = await runCliAsync(
				[...args, "--config", CONFIG, "-t", "matches its stored snapshot"],
				options,
			);

			expect(initial.exitCode, initial.stderr + initial.stdout).toBe(0);
			expect(initial.stdout).toMatch(/Snapshots[^\n]*1 passed/);
			expect(readFileSync(outputExisting, "utf8")).toBe(original);

			const ci = await runCliAsync(
				[...args, "--config", CI_CONFIG, "--formatters", "json"],
				options,
			);
			const ciOutput = ci.stderr + ci.stdout;

			expect(ci.exitCode, ciOutput).toBe(1);
			expect(ciOutput).toContain("New snapshot was not written");
			expect(existsSync(sourceNew)).toBe(false);
			expect(existsSync(outputNew)).toBe(false);

			writeFileSync(sourceExisting, original.replace("stored value", "old value"));
			writeFileSync(outputExisting, original.replace("stored value", "old value"));
			const updated = await runCliAsync([...args, "--config", CONFIG, "-u"], options);

			expect(updated.exitCode, updated.stderr + updated.stdout).toBe(0);
			expect(readFileSync(sourceExisting, "utf8")).toContain('"stored value"');
			expect(readFileSync(sourceExisting, "utf8")).toContain("local exports = {}");
			expect(readFileSync(outputExisting, "utf8")).toBe(readFileSync(sourceExisting, "utf8"));
			expect(readFileSync(sourceNew, "utf8")).toContain('"new value"');
			expect(readFileSync(outputNew, "utf8")).toBe(readFileSync(sourceNew, "utf8"));

			expect(existsSync(path.join(cwd, ".jest-roblox/r-engine-host-timings.json"))).toBe(
				true,
			);
		},
	);

	it.skipIf(!rojoOnPath())(
		"should pass a project whose tests r-engine emulates",
		async ({ expect, task }) => {
			expect.assertions(2);

			const result = await runProjectAsync("live-place-shared", task.timeout);

			expect(result.exitCode, result.output).toBe(0);
			expect(result.stdout, result.output).toMatch(/Tests {2}\d+ passed/);
		},
	);

	it.skipIf(!rojoOnPath())(
		"should write an lcov report mapped to the TypeScript source",
		async ({ expect, task }) => {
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
		},
	);

	it.skipIf(!rojoOnPath())(
		"should block only the test that calls the member Jest probes at load",
		async ({ expect, task }) => {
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
		},
	);

	it.skipIf(!rojoOnPath())(
		"should block tests that reach an unemulated member even when they catch the error",
		async ({ expect, task }) => {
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
		},
	);
});
