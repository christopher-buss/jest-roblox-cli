import { type } from "arktype";
import { readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { assert, describe, it } from "vitest";

import { formatResult, loadConfig, runJestRobloxAsync } from "#src/api.ts";
import { runCliAsync } from "#test/helpers/e2e/helpers.ts";
import { CONFIG, createSandbox, includeAllRengineSpecs } from "#test/helpers/e2e/r-engine.ts";

const hostTimeResult = type({
	testResults: type({
		hostMs: "number",
		testResults: type({ hostMs: "number" }).array(),
	}).array(),
});

describe("r-engine backend timing", () => {
	it("should report host time for a non-yielding computation and a simulated wait", async ({
		expect,
		task,
	}) => {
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
	});

	it("should report measured file work on a shared clock across two workers", async ({
		expect,
		task,
	}) => {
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
		const totalFileMs = intervals.reduce((sum, { endMs, startMs }) => sum + endMs - startMs, 0);

		expect(filesMs).toBe(Math.round(totalFileMs - firstPairOverlap - secondPairOverlap));
		expect(startupMs + setupMs + filesMs).toBe(Math.round(timing.executionMs));
		expect(Object.values(parts).reduce((sum, ms) => sum + ms, 0)).toBe(Number(duration[1]));
	});

	it.for([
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

	it("should give a queued file group only the remaining project budget", async ({
		expect,
		task,
	}) => {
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
		const budgetSpec = `${imports}
it("spends the budget", function()
	local sum = 0
	while true do
		for index = 1, 100000 do
			sum += math.sin(index)
		end
		task.wait()
	end
end, 10000000)
`;
		writeFileSync(first, budgetSpec);
		writeFileSync(path.join(cwd, "src/r-engine/queued.spec.ts"), "");
		writeFileSync(path.join(cwd, "out/r-engine/queued.spec.luau"), budgetSpec);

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
		expect(output).toMatch(/PkgREngine\/queued\.spec[^\n]*\n\s*Timed out after 5s/);
	});
});
