import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import * as path from "node:path";
import { describe, it } from "vitest";

import type { FileSystem } from "../../file-system/file-system.ts";
import { validatePackages } from "./validation.ts";

const ROOT = path.resolve("/repo");
const FOO_DIR = path.join(ROOT, "packages/foo");

function projectJson(json: JSONObject): string {
	return JSON.stringify(json);
}

function validateFoo(fileSystem: FileSystem): ReturnType<typeof validatePackages> {
	return validatePackages(
		[
			{
				name: "@example/foo",
				packageDirectory: FOO_DIR,
				rojoProjectPath: path.join(FOO_DIR, "test.project.json"),
			},
		],
		fileSystem,
	);
}

describe(validatePackages, () => {
	it("should return no errors when all files and $path targets resolve", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem({
			[path.join(FOO_DIR, "jest.config.ts")]: "export default {}",
			[path.join(FOO_DIR, "src/init.luau")]: "return {}",
			[path.join(FOO_DIR, "test.project.json")]: projectJson({
				name: "foo-test",
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { $path: "src" },
				},
			}),
		});

		const errors = validateFoo(fileSystem);

		expect(errors).toStrictEqual([]);
	});

	it("should report when rojoProject file is missing", ({ expect }) => {
		expect.assertions(3);

		const { fileSystem } = createMemoryFileSystem({
			[path.join(FOO_DIR, "jest.config.ts")]: "export default {}",
		});

		const errors = validateFoo(fileSystem);

		expect(errors).toHaveLength(1);
		expect(errors[0]!.package).toBe("@example/foo");
		expect(errors[0]!.reason).toMatch(/rojoProject not found/);
	});

	it("should report when rojoProject fails to parse", ({ expect }) => {
		expect.assertions(3);

		const { fileSystem } = createMemoryFileSystem({
			[path.join(FOO_DIR, "test.project.json")]: "not json {{",
		});

		const errors = validateFoo(fileSystem);

		expect(errors).toHaveLength(1);
		expect(errors[0]!.package).toBe("@example/foo");
		expect(errors[0]!.reason).toMatch(/failed to parse rojoProject/);
	});

	it("should report each missing $path target", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem({
			[path.join(FOO_DIR, "src/init.luau")]: "",
			[path.join(FOO_DIR, "test.project.json")]: projectJson({
				name: "foo-test",
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { $path: "src" },
					ServerScriptService: { $path: "server" },
				},
			}),
		});

		const errors = validateFoo(fileSystem);

		expect(errors).toStrictEqual([
			{ package: "@example/foo", reason: "$path target not found: server" },
		]);
	});

	it("should not report a missing optional $path target", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem({
			[path.join(FOO_DIR, "src/init.luau")]: "",
			[path.join(FOO_DIR, "test.project.json")]: projectJson({
				name: "foo-test",
				tree: {
					$className: "DataModel",
					ReplicatedStorage: {
						$path: "src",
						DevPackages: { $path: { optional: "DevPackages" } },
					},
				},
			}),
		});

		const errors = validateFoo(fileSystem);

		expect(errors).toStrictEqual([]);
	});

	it("should validate multiple packages and aggregate errors", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem();

		const barDirectory = path.join(ROOT, "packages/bar");

		volume.fromJSON({
			[path.join(barDirectory, "test.project.json")]: projectJson({
				name: "bar-test",
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { $path: "missing" },
				},
			}),
			[path.join(FOO_DIR, "test.project.json")]: projectJson({
				name: "foo-test",
				tree: { $className: "DataModel" },
			}),
		});

		const errors = validatePackages(
			[
				{
					name: "@example/foo",
					packageDirectory: FOO_DIR,
					rojoProjectPath: path.join(FOO_DIR, "test.project.json"),
				},
				{
					name: "@example/bar",
					packageDirectory: barDirectory,
					rojoProjectPath: path.join(barDirectory, "test.project.json"),
				},
			],
			fileSystem,
		);

		expect(errors).toStrictEqual([
			{ package: "@example/bar", reason: "$path target not found: missing" },
		]);
	});
});
