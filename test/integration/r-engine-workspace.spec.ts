import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { DEFAULT_CONFIG, runJestRobloxAsync } from "@isentinel/jest-roblox/api";

import { type } from "arktype";
import * as path from "node:path";
import process from "node:process";
import { describe, it, vi } from "vitest";

import type { FakeJob } from "#test/helpers/integration/fake-r-engine.ts";
import { fakeRengineSeams, passingResult } from "#test/helpers/integration/r-engine-run.ts";

type Seams = NonNullable<Parameters<typeof runJestRobloxAsync>[0]["seams"]>;
type PackageConfig = Awaited<ReturnType<Seams["loadPackageConfig"]>>;
type DeclaredConfig = PackageConfig["declared"];
type PackageExtra = Pick<DeclaredConfig, "rEnginePath" | "workers">;

const ROOT = path.resolve("/ws");
const PACKAGES = ["alpha", "beta"];
const requestSchema = type({ jobs: type({ harness: "string" }).array(), workers: "number" });

function packageDirectory(name: string): string {
	return path.join(ROOT, "packages", name);
}

function passingRun(name: string, spec = "math"): string {
	return JSON.stringify(
		passingResult(`ReplicatedStorage/${name}/${spec}.spec`, [`${name} adds`]),
	);
}

function seedPackage(name: string, specs: ReadonlyArray<string>): Record<string, string> {
	const directory = packageDirectory(name);
	return {
		[path.join(directory, "default.project.json")]: JSON.stringify({
			name,
			tree: {
				$className: "DataModel",
				ReplicatedStorage: { [name]: { $path: "out" } },
			},
		}),
		[path.join(directory, "jest.config.ts")]: "export default {};",
		...Object.fromEntries(
			specs.map((spec) => [path.join(directory, "out", `${spec}.spec.luau`), ""]),
		),
		[path.join(directory, "package.json")]: `{"name":"${name}"}`,
	};
}

function packageConfig(
	name: string,
	{ extra, rootDir }: { extra: PackageExtra; rootDir: string },
): PackageConfig {
	const root = {
		backend: "r-engine",
		luauRoots: ["out"],
		rojoProject: "default.project.json",
		...extra,
	} satisfies DeclaredConfig;
	const test = {
		projects: [{ test: { displayName: name, include: ["out/**/*.spec.luau"], outDir: "out" } }],
		testMatch: ["**/*.spec.luau"],
	};
	return {
		declared: { ...root, test },
		resolved: { ...structuredClone(DEFAULT_CONFIG), ...root, ...test, rootDir },
	};
}

function startWorkspaceRun(
	jobs: ReadonlyArray<FakeJob>,
	{
		extra = () => ({}),
		packages = PACKAGES,
		specs = ["math"],
	}: {
		extra?: (name: string) => PackageExtra;
		packages?: ReadonlyArray<string>;
		specs?: ReadonlyArray<string>;
	} = {},
) {
	vi.spyOn(process, "cwd").mockReturnValue(ROOT);
	const { fileSystem } = createMemoryFileSystem(
		{
			[path.join(ROOT, "pnpm-workspace.yaml")]: "packages:\n  - packages/*\n",
			...Object.assign({}, ...packages.map((name) => seedPackage(name, specs))),
		},
		ROOT,
	);
	const { fake, seams } = fakeRengineSeams({ fileSystem, jobs });
	const run = runJestRobloxAsync({
		cli: { formatters: ["json"], packages: packages.join(","), workspace: true },
		config: { ...structuredClone(DEFAULT_CONFIG), rootDir: ROOT },
		fileSystem,
		seams: {
			...seams,
			loadPackageConfig: async ({ cwd }) => {
				const directory = cwd ?? ROOT;
				const name = path.basename(directory);
				return packageConfig(name, { extra: extra(name), rootDir: directory });
			},
		},
	});
	return { fake, run };
}

describe("r-engine workspace runs", () => {
	it("should materialize each package in its batch job and report both packages", async ({
		expect,
	}) => {
		expect.assertions(3);

		const { fake, run } = startWorkspaceRun(
			PACKAGES.map((name) => ({ jestOutput: passingRun(name) })),
		);
		const { projectResults } = await run;
		const request = requestSchema.assert(fake.requests[0]);

		expect(request.jobs.map(({ harness }) => harness)).toStrictEqual([
			expect.stringContaining('"pkg":"alpha"'),
			expect.stringContaining('"pkg":"beta"'),
		]);
		expect(projectResults.map(({ displayName }) => displayName)).toStrictEqual(PACKAGES);
		expect(projectResults.map(({ result }) => result.result.numPassedTests)).toStrictEqual([
			1, 1,
		]);
	});

	it("should materialize the package in each File Group of a split package", async ({
		expect,
	}) => {
		expect.assertions(2);

		const { fake, run } = startWorkspaceRun(
			[
				{ jestOutput: passingRun("alpha", "one") },
				{ jestOutput: passingRun("alpha", "two") },
			],
			{ packages: ["alpha"], specs: ["one", "two"] },
		);
		const { projectResults } = await run;
		const request = requestSchema.assert(fake.requests[0]);

		expect(request.jobs.map(({ harness }) => harness)).toStrictEqual([
			expect.stringContaining('"pkg":"alpha"'),
			expect.stringContaining('"pkg":"alpha"'),
		]);
		expect(
			projectResults.flatMap(({ result }) => {
				return result.result.testResults.map(({ testFilePath }) => {
					return path.basename(testFilePath);
				});
			}),
		).toStrictEqual(["one.spec.luau", "two.spec.luau"]);
	});

	it("should refuse packages that disagree on the r-engine path", async ({ expect }) => {
		expect.assertions(1);

		const { run } = startWorkspaceRun([], {
			extra: (name) => ({ rEnginePath: `${name}/r-engine` }),
		});

		await expect(run).rejects.toMatchObject({
			name: "WorkspaceConsensusError",
			field: "rEnginePath",
		});
	});
});
