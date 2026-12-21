import type { RojoTreeNode } from "@isentinel/rojo-utils";

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, inject, it, type TestContext } from "vitest";

import { buildPlaceAsync } from "#src/staging/place-builder.ts";
import type { PackageDescriptor } from "#src/staging/synthesizer.ts";
import { nodeChildProcessRunner } from "#src/utils/child-process.ts";
import { nodeFileSystem } from "#src/utils/file-system.ts";
import {
	childNames,
	descend,
	namedNodes,
	nodesBuiltFrom,
	readSourcemap,
} from "#test/helpers/e2e/sourcemap.ts";

function createTemporaryDirectory(onTestFinished: TestContext["onTestFinished"]): string {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), "synth-rojo-"));
	onTestFinished(() => {
		fs.rmSync(directory, { force: true, recursive: true });
	});
	return directory;
}

const VENDOR_SHARED = { Vendor: { Shared: { $path: "../../shared" } } } satisfies RojoTreeNode;
const RBXTS_INCLUDE = {
	rbxts_include: {
		$path: "../../include",
		node_modules: { $path: "../../vendor/node_modules.project.json" },
	},
} satisfies RojoTreeNode;

function writePackage({
	name,
	shared,
	workspace,
}: {
	name: string;
	shared: RojoTreeNode;
	workspace: string;
}): PackageDescriptor {
	const packageDirectory = path.join(workspace, "packages", name);
	fs.mkdirSync(path.join(packageDirectory, "src"), { recursive: true });
	fs.writeFileSync(path.join(packageDirectory, "src", `${name}.luau`), "return {}\n");
	fs.writeFileSync(
		path.join(packageDirectory, "test.project.json"),
		JSON.stringify({
			name: `${name}-test`,
			tree: {
				$className: "DataModel",
				ReplicatedStorage: {
					...shared,
					$className: "ReplicatedStorage",
					Src: { $path: "src" },
				},
			},
		}),
	);

	return {
		name: `@halcyon/${name}`,
		rojoProjectPath: path.join(packageDirectory, "test.project.json"),
	};
}

const NODE_MODULES_LEAVES = ["services", "t"];

function writeSharedDependencies(workspace: string): void {
	const include = path.join(workspace, "include");
	fs.mkdirSync(include, { recursive: true });
	fs.writeFileSync(path.join(include, "runtime.luau"), "return {}\n");

	for (const leaf of NODE_MODULES_LEAVES) {
		const directory = path.join(workspace, "vendor/packages", leaf);
		fs.mkdirSync(directory, { recursive: true });
		fs.writeFileSync(path.join(directory, "init.luau"), "return {}\n");
		fs.writeFileSync(path.join(directory, `${leaf}Helper.luau`), "return {}\n");
	}

	fs.writeFileSync(
		path.join(workspace, "vendor/node_modules.project.json"),
		JSON.stringify({
			name: "node_modules",
			tree: {
				"$className": "Folder",
				"@rbxts": {
					$className: "Folder",
					...Object.fromEntries(
						NODE_MODULES_LEAVES.map((leaf) => [leaf, { $path: `packages/${leaf}` }]),
					),
				},
			},
		}),
	);
}

describe("synthesizer + rojo build integration", () => {
	it.skipIf(!inject("rojoOnPath"))(
		"should build a directory two packages mount into the place once",
		async ({ expect, onTestFinished }) => {
			expect.assertions(4);

			const workspace = createTemporaryDirectory(onTestFinished);
			const shared = path.join(workspace, "shared");
			fs.mkdirSync(shared, { recursive: true });
			fs.writeFileSync(path.join(shared, "sharedModule.luau"), "return {}\n");

			const synthDirectory = path.join(workspace, ".jest-roblox/workspace");
			const synthProjectPath = path.join(synthDirectory, "synthesized.project.json");
			await buildPlaceAsync({
				childProcess: nodeChildProcessRunner,
				fileSystem: nodeFileSystem,
				jestPatches: false,
				packages: [
					writePackage({ name: "foo", shared: VENDOR_SHARED, workspace }),
					writePackage({ name: "bar", shared: VENDOR_SHARED, workspace }),
				],
				placeFile: path.join(synthDirectory, "synthesized.rbxl"),
				projectFile: synthProjectPath,
			});

			const root = readSourcemap(synthProjectPath);
			const pool = namedNodes(root, "__shared");

			expect(namedNodes(root, "sharedModule")).toHaveLength(1);
			expect(pool).toHaveLength(1);
			expect(childNames(pool[0]!)).toHaveLength(1);
			expect(namedNodes(root, "Shared").map((node) => childNames(node))).toStrictEqual([
				[],
				[],
			]);
		},
	);

	it.skipIf(!inject("rojoOnPath"))(
		"should build one copy of a shared include tree that keeps its own children",
		async ({ expect, onTestFinished }) => {
			expect.assertions(5);

			const workspace = createTemporaryDirectory(onTestFinished);
			writeSharedDependencies(workspace);

			const synthDirectory = path.join(workspace, ".jest-roblox/workspace");
			const synthProjectPath = path.join(synthDirectory, "synthesized.project.json");
			await buildPlaceAsync({
				childProcess: nodeChildProcessRunner,
				fileSystem: nodeFileSystem,
				jestPatches: false,
				packages: [
					writePackage({ name: "foo", shared: RBXTS_INCLUDE, workspace }),
					writePackage({ name: "bar", shared: RBXTS_INCLUDE, workspace }),
				],
				placeFile: path.join(synthDirectory, "synthesized.rbxl"),
				projectFile: synthProjectPath,
			});

			const root = readSourcemap(synthProjectPath);

			expect(nodesBuiltFrom(root, path.join(workspace, "include/runtime.luau"))).toHaveLength(
				1,
			);
			expect(
				NODE_MODULES_LEAVES.flatMap((leaf) => {
					return nodesBuiltFrom(
						root,
						path.join(workspace, `vendor/packages/${leaf}/${leaf}Helper.luau`),
					);
				}),
			).toHaveLength(NODE_MODULES_LEAVES.length);
			expect(namedNodes(root, "rbxts_include").map((node) => childNames(node))).toStrictEqual(
				[["node_modules"], ["node_modules"]],
			);
			expect(
				namedNodes(root, "rbxts_include").map((stage) => {
					return NODE_MODULES_LEAVES.map(
						(leaf) => descend(stage, "node_modules", "@rbxts", leaf)!.name,
					);
				}),
			).toStrictEqual([NODE_MODULES_LEAVES, NODE_MODULES_LEAVES]);
			expect(namedNodes(root, "__shared")).toHaveLength(1);
		},
	);
});
