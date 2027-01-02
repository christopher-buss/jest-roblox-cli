import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import type { RojoTreeNode } from "@isentinel/rojo-utils";

import * as path from "node:path";
import { describe, it } from "vitest";

import { posixPath } from "#test/helpers/posix-path.ts";
import { clockTimingCollector } from "#test/helpers/unit/clock-timing-collector.ts";
import { createResolvedConfig } from "#test/helpers/unit/resolved-config.ts";
import type { RelatedRunInput } from "./related-run.ts";
import { resolveRelatedRun } from "./related-run.ts";

const ROOT = path.resolve("/project");
const TREE = {
	$className: "DataModel",
	ReplicatedStorage: { $className: "ReplicatedStorage", $path: "src" },
} satisfies RojoTreeNode;

function gitReplying(stdoutByCommand: Record<string, string>): RelatedRunInput["seams"] {
	return {
		childProcess: { execFileSync: (_file, args) => stdoutByCommand[args.join(" ")] ?? "" },
	};
}

function resolve({
	rojoTree,
	...rest
}: Partial<Pick<RelatedRunInput, "seams">> &
	Pick<RelatedRunInput, "cli" | "rootConfig"> & {
		rojoTree: RojoTreeNode | undefined;
	}): ReturnType<typeof resolveRelatedRun> {
	return resolveRelatedRun({
		fileSystem: createMemoryFileSystem().fileSystem,
		readRojoTree: () => rojoTree,
		seams: gitReplying({}),
		timing: clockTimingCollector(),
		...rest,
	});
}

describe(resolveRelatedRun, () => {
	it("should resolve nothing on a full run", ({ expect }) => {
		expect.assertions(1);

		const run = resolve({
			cli: {},
			rojoTree: TREE,
			rootConfig: createResolvedConfig({ rootDir: ROOT }),
		});

		expect(run).toBeUndefined();
	});

	it("should resolve files against the root and mounts against the Rojo project folder", ({
		expect,
	}) => {
		expect.assertions(2);

		const run = resolve({
			cli: { related: ["src/a.luau"] },
			rojoTree: TREE,
			rootConfig: createResolvedConfig({
				rojoProject: "places/game.project.json",
				rootDir: ROOT,
			}),
		});

		expect(run!.files).toStrictEqual([path.join(ROOT, "src", "a.luau")]);
		expect(run!.scope.rojoRoots).toStrictEqual([posixPath(path.join(ROOT, "places", "src"))]);
	});

	it("should scope the files changed since the ref", ({ expect }) => {
		expect.assertions(2);

		const run = resolve({
			cli: { changed: "main" },
			rojoTree: TREE,
			rootConfig: createResolvedConfig({
				rojoProject: "default.project.json",
				rootDir: ROOT,
			}),
			seams: gitReplying({
				"diff --name-only --no-renames -z main...HEAD": "src/a.luau\0",
				"rev-parse --show-toplevel": `${ROOT}\n`,
			}),
		});

		expect(run).toMatchObject({
			files: [posixPath(path.join(ROOT, "src", "a.luau"))],
			kind: "changed",
			since: "main",
		});
		expect(run!.scope.rojoRoots).toStrictEqual([posixPath(path.join(ROOT, "src"))]);
	});

	it("should take the default lockfile triggers and no mounts without a Rojo tree", ({
		expect,
	}) => {
		expect.assertions(2);

		const run = resolve({
			cli: { related: ["src/a.luau"] },
			rojoTree: undefined,
			rootConfig: createResolvedConfig({ rootDir: ROOT }),
		});

		expect(run!.scope.rojoRoots).toStrictEqual([]);
		expect(run!.scope.forceRerunTriggers).toContain("pnpm-lock.yaml");
	});
});
