import { describe, it } from "vitest";

import type { IndexedJestArgv } from "./jest-argv.ts";
import {
	generateMaterializerScript,
	generateWorkStealingScript,
	toMaterializerEntry,
} from "./materializer-script.ts";

function createArgv(overrides: Partial<IndexedJestArgv> = {}): IndexedJestArgv {
	return { runnerJobIndex: 0, testMatch: ["**/*.spec"], ...overrides };
}

describe("materializer-script", () => {
	describe(generateMaterializerScript, () => {
		it("should return an empty JSON array as the task's game output", ({ expect }) => {
			expect.assertions(1);

			const script = generateMaterializerScript([
				{ config: createArgv(), pkg: "@example/foo", project: "core" },
			]);

			expect(script).toMatch(/\),\s*"\[\]"\s*--#endregion\s*$/);
		});

		it("should embed entry pkg and project in the substituted template", ({ expect }) => {
			expect.assertions(3);

			const script = generateMaterializerScript([
				{
					config: createArgv(),
					pkg: "@example/foo",
					project: "core",
				},
			]);

			expect(script).toContain('"pkg":"@example/foo"');
			expect(script).toContain('"project":"core"');
			expect(script).toContain("Jest.runCLI");
		});

		it("should preserve order across same-pkg multi-project entries", ({ expect }) => {
			expect.assertions(2);

			const script = generateMaterializerScript([
				{ config: createArgv(), pkg: "@example/foo", project: "core" },
				{
					config: createArgv(),
					pkg: "@example/foo",
					project: "integration",
				},
				{ config: createArgv(), pkg: "@example/foo", project: "e2e" },
			]);

			const corePosition = script.indexOf('"project":"core"');
			const integrationPosition = script.indexOf('"project":"integration"');
			const e2ePosition = script.indexOf('"project":"e2e"');

			expect(corePosition).toBeLessThan(integrationPosition);
			expect(integrationPosition).toBeLessThan(e2ePosition);
		});

		it("should preserve order across multi-pkg multi-project entries", ({ expect }) => {
			expect.assertions(3);

			const script = generateMaterializerScript([
				{
					config: createArgv(),
					pkg: "@example/foo",
					project: "alpha",
				},
				{ config: createArgv(), pkg: "@example/bar", project: "beta" },
				{
					config: createArgv(),
					pkg: "@example/bar",
					project: "gamma",
				},
			]);

			const fooPosition = script.indexOf('"pkg":"@example/foo"');
			const firstBarPosition = script.indexOf('"pkg":"@example/bar"');
			const lastBarPosition = script.lastIndexOf('"pkg":"@example/bar"');

			expect(fooPosition).toBeGreaterThanOrEqual(0);
			expect(fooPosition).toBeLessThan(firstBarPosition);
			expect(lastBarPosition).toBeGreaterThan(firstBarPosition);
		});

		it("should wrap entries in an entries envelope", ({ expect }) => {
			expect.assertions(1);

			const script = generateMaterializerScript([
				{ config: createArgv(), pkg: "@example/foo", project: "core" },
			]);

			expect(script).toContain('"entries":[');
		});

		it("should embed the entry's argv", ({ expect }) => {
			expect.assertions(1);

			const script = generateMaterializerScript([
				{
					config: createArgv({ testMatch: ["**/*.spec"] }),
					pkg: "@example/foo",
					project: "core",
				},
			]);

			expect(script).toContain('"testMatch":["**/*.spec"]');
		});

		it("should include jestPath in the substituted Jest argv when set", ({ expect }) => {
			expect.assertions(1);

			const script = generateMaterializerScript([
				{
					config: createArgv({
						jestPath: "ReplicatedStorage/Packages/_Index/Jest",
					}),
					pkg: "@example/foo",
					project: "core",
				},
			]);

			expect(script).toContain('"jestPath":"ReplicatedStorage/Packages/_Index/Jest"');
		});

		it("should bundle the setup-paths resolver so Luau converts strings to Instances", ({
			expect,
		}) => {
			expect.assertions(2);

			const script = generateMaterializerScript([
				{
					config: createArgv({
						setupFilesAfterEnv: ["ReplicatedStorage/Pkg/Shared/setup"],
					}),
					pkg: "@example/foo",
					project: "core",
				},
			]);

			expect(script).toContain("setupFilesAfterEnv");
			expect(script).toMatch(
				/jestConfig\.setupFiles = \w*resolvePaths\(config\.setupFiles\)/,
			);
		});

		it("should bundle the per-package coverage reset/capture logic into the materializer template", ({
			expect,
		}) => {
			expect.assertions(2);

			const script = generateMaterializerScript([
				{ config: createArgv(), pkg: "@example/foo", project: "core" },
			]);

			expect(script).toContain("__jest_roblox_cov");
			expect(script).toMatch(/runnerCoverage/);
		});

		it("should embed a payload holding the long-string terminator above its level", ({
			expect,
		}) => {
			expect.assertions(1);

			const script = generateMaterializerScript([
				{
					config: createArgv({ jestPath: "boom]=]bad" }),
					pkg: "@example/foo",
					project: "core",
				},
			]);

			expect(script).toMatch(/JSONDecode\(\[==\[\{.*boom\]=\]bad.*\}\]==\]\)/);
		});
	});

	describe(generateWorkStealingScript, () => {
		it("should embed queueId and invisibilityWindowSeconds alongside the entries", ({
			expect,
		}) => {
			expect.assertions(3);

			const script = generateWorkStealingScript({
				inputs: [
					{
						config: createArgv(),
						pkg: "@example/foo",
						project: "core",
					},
				],
				invisibilityWindowSeconds: 90,
				queueId: "queue-uuid-1",
			});

			expect(script).toContain('"queueId":"queue-uuid-1"');
			expect(script).toContain('"invisibilityWindowSeconds":90');
			expect(script).toContain('"pkg":"@example/foo"');
		});

		it("should embed the queue TTL only when one is given", ({ expect }) => {
			expect.assertions(2);

			const inputs = [{ config: createArgv(), pkg: "@example/foo", project: "core" }];

			const script = generateWorkStealingScript({
				inputs,
				invisibilityWindowSeconds: 90,
				queueId: "queue-uuid-1",
				queueTtlSeconds: 120,
			});

			expect(
				generateWorkStealingScript({
					inputs,
					invisibilityWindowSeconds: 90,
					queueId: "queue-uuid-1",
				}),
			).not.toContain('"queueTtlSeconds":');
			expect(script).toContain('"queueTtlSeconds":120');
		});

		it("should embed a result budget only when one is given", ({ expect }) => {
			expect.assertions(2);

			const inputs = [{ config: createArgv(), pkg: "@example/foo", project: "core" }];

			expect(
				generateWorkStealingScript({
					inputs,
					invisibilityWindowSeconds: 90,
					queueId: "queue-uuid-3",
				}),
			).not.toContain('"resultBudgetBytes":');
			expect(
				generateWorkStealingScript({
					inputs,
					invisibilityWindowSeconds: 90,
					queueId: "queue-uuid-3",
					resultBudgetBytes: 2048,
				}),
			).toContain('"resultBudgetBytes":2048');
		});

		it("should preserve entries in input order", ({ expect }) => {
			expect.assertions(1);

			const script = generateWorkStealingScript({
				inputs: [
					{
						config: createArgv(),
						pkg: "@example/foo",
						project: "alpha",
					},
					{
						config: createArgv(),
						pkg: "@example/bar",
						project: "beta",
					},
				],
				invisibilityWindowSeconds: 60,
				queueId: "queue-uuid-2",
			});

			expect(script.indexOf('"pkg":"@example/foo"')).toBeLessThan(
				script.indexOf('"pkg":"@example/bar"'),
			);
		});

		it("should embed a queueId holding the long-string terminator above its level", ({
			expect,
		}) => {
			expect.assertions(1);

			const script = generateWorkStealingScript({
				inputs: [
					{
						config: createArgv(),
						pkg: "@example/foo",
						project: "core",
					},
				],
				invisibilityWindowSeconds: 60,
				queueId: "queue]=]bad",
			});

			expect(script).toMatch(/JSONDecode\(\[==\[\{.*queue\]=\]bad.*\}\]==\]\)/);
		});

		it("should embed sortedMapId and streamingTtlSeconds when streaming is configured", ({
			expect,
		}) => {
			expect.assertions(2);

			const script = generateWorkStealingScript({
				inputs: [
					{
						config: createArgv(),
						pkg: "@example/foo",
						project: "core",
					},
				],
				invisibilityWindowSeconds: 90,
				queueId: "queue-uuid-1",
				streaming: { sortedMapId: "stream-uuid", ttlSeconds: 300 },
			});

			expect(script).toContain('"sortedMapId":"stream-uuid"');
			expect(script).toContain('"streamingTtlSeconds":300');
		});

		it("should omit streaming payload fields when streaming is not configured", ({
			expect,
		}) => {
			expect.assertions(2);

			const script = generateWorkStealingScript({
				inputs: [
					{
						config: createArgv(),
						pkg: "@example/foo",
						project: "core",
					},
				],
				invisibilityWindowSeconds: 90,
				queueId: "queue-uuid-1",
			});

			expect(script).not.toContain('"sortedMapId":');
			expect(script).not.toContain('"streamingTtlSeconds":');
		});
	});

	describe("generateMaterializerScript with streaming", () => {
		it("should embed sortedMapId when streaming is configured", ({ expect }) => {
			expect.assertions(1);

			const script = generateMaterializerScript(
				[
					{
						config: createArgv(),
						pkg: "@example/foo",
						project: "core",
					},
				],
				{ streaming: { sortedMapId: "stream-uuid" } },
			);

			expect(script).toContain('"sortedMapId":"stream-uuid"');
		});
	});

	describe("bail payload", () => {
		it("should embed bail in the single-task payload when requested", ({ expect }) => {
			expect.assertions(1);

			const script = generateMaterializerScript(
				[
					{
						config: createArgv(),
						pkg: "@example/foo",
						project: "core",
					},
				],
				{ bail: true },
			);

			expect(script).toContain('"bail":true');
		});

		it("should embed bail in the work-stealing payload when requested", ({ expect }) => {
			expect.assertions(1);

			const script = generateWorkStealingScript({
				bail: true,
				inputs: [
					{
						config: createArgv(),
						pkg: "@example/foo",
						project: "core",
					},
				],
				invisibilityWindowSeconds: 90,
				queueId: "queue-uuid-1",
			});

			expect(script).toContain('"bail":true');
		});

		it("should embed the bail signal map when one is given", ({ expect }) => {
			expect.assertions(1);

			const script = generateWorkStealingScript({
				bail: true,
				bailMapId: "bail-uuid",
				inputs: [
					{
						config: createArgv(),
						pkg: "@example/foo",
						project: "core",
					},
				],
				invisibilityWindowSeconds: 90,
				queueId: "queue-uuid-1",
			});

			expect(script).toContain('"bailMapId":"bail-uuid"');
		});

		it("should omit the bail signal map when none is given", ({ expect }) => {
			expect.assertions(1);

			const script = generateMaterializerScript(
				[
					{
						config: createArgv(),
						pkg: "@example/foo",
						project: "core",
					},
				],
				{ bail: true },
			);

			expect(script).not.toContain('"bailMapId":');
		});

		it("should omit bail from the payload when not requested", ({ expect }) => {
			expect.assertions(1);

			const script = generateMaterializerScript([
				{ config: createArgv(), pkg: "@example/foo", project: "core" },
			]);

			expect(script).not.toContain('"bail":');
		});
	});

	describe(toMaterializerEntry, () => {
		it("should name the job's package, project and request index", ({ expect }) => {
			expect.assertions(1);

			const argv = createArgv();

			expect(
				toMaterializerEntry({ argv, displayName: "core", pkg: "@example/foo" }, 3),
			).toStrictEqual({
				config: { ...argv, runnerJobIndex: 3 },
				pkg: "@example/foo",
				project: "core",
			});
		});

		it("should refuse a job with no package", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return toMaterializerEntry({ argv: createArgv(), displayName: "core" }, 0);
			}).toThrow('Workspace entry for project "core" is missing its package name (pkg)');
		});
	});
});
