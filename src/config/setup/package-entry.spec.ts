import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import * as path from "node:path";
import { describe, it } from "vitest";

import { resolvePackageEntry } from "./package-entry.ts";

const ROOT = path.resolve("/project");

function at(relativePath: string): string {
	return path.join(ROOT, relativePath);
}

function resolveIn(
	files: Record<string, string>,
	{ configDirectory = ROOT, specifier }: { configDirectory?: string; specifier: string },
): Array<string> {
	const { fileSystem } = createMemoryFileSystem(files, ROOT);
	return resolvePackageEntry({ configDirectory, fileSystem, specifier });
}

function manifest(fields: Record<string, unknown>): string {
	return JSON.stringify(fields);
}

describe(resolvePackageEntry, () => {
	it("should take the runtime target of an export and skip source and types", ({ expect }) => {
		expect.assertions(1);

		const entries = resolveIn(
			{
				"node_modules/@scope/pkg/package.json": manifest({
					exports: {
						"./setup": {
							default: "./out/setup.luau",
							source: "./src/setup.ts",
							types: "./out/setup.d.ts",
						},
					},
				}),
			},
			{ specifier: "@scope/pkg/setup" },
		);

		expect(entries).toStrictEqual([at("node_modules/@scope/pkg/out/setup.luau")]);
	});

	it.for(["node", "require", "import"])(
		"should take the target under the %s condition",
		(condition, { expect }) => {
			expect.assertions(1);

			const entries = resolveIn(
				{
					"node_modules/pkg/package.json": manifest({
						exports: { ".": { browser: "./browser.luau", [condition]: "./init.luau" } },
					}),
				},
				{ specifier: "pkg" },
			);

			expect(entries).toStrictEqual([at("node_modules/pkg/init.luau")]);
		},
	);

	it("should throw when the exports give no target for the subpath", ({ expect }) => {
		expect.assertions(1);

		expect(() => {
			resolveIn(
				{ "node_modules/pkg/package.json": manifest({ exports: { ".": "./init.luau" } }) },
				{ specifier: "pkg/missing" },
			);
		}).toThrow(
			expect.objectContaining({
				cause: expect.objectContaining({
					message: expect.stringContaining("'./missing' is not defined"),
				}),
				message: 'Could not resolve module "pkg/missing" through its package exports.',
			}),
		);
	});

	it("should probe the main entry for Luau extensions without exports", ({ expect }) => {
		expect.assertions(1);

		const entries = resolveIn(
			{
				"node_modules/pkg/out/init.luau": "return nil",
				"node_modules/pkg/package.json": manifest({ main: "out/init" }),
			},
			{ specifier: "pkg" },
		);

		expect(entries).toStrictEqual([at("node_modules/pkg/out/init.luau")]);
	});

	it("should probe a subpath with the lua extension without exports", ({ expect }) => {
		expect.assertions(1);

		const entries = resolveIn(
			{
				"node_modules/@scope/pkg/out/setup.lua": "return nil",
				"node_modules/@scope/pkg/package.json": manifest({}),
			},
			{ specifier: "@scope/pkg/out/setup" },
		);

		expect(entries).toStrictEqual([at("node_modules/@scope/pkg/out/setup.lua")]);
	});

	it("should take a subpath that names a file as is", ({ expect }) => {
		expect.assertions(1);

		const entries = resolveIn(
			{
				"node_modules/pkg/package.json": manifest({}),
				"node_modules/pkg/setup.luau": "return nil",
				"node_modules/pkg/setup.luau.luau": "return nil",
			},
			{ specifier: "pkg/setup.luau" },
		);

		expect(entries).toStrictEqual([at("node_modules/pkg/setup.luau")]);
	});

	it("should take the init module of the package folder without exports or main", ({
		expect,
	}) => {
		expect.assertions(1);

		const entries = resolveIn(
			{
				"node_modules/pkg/init.luau": "return nil",
				"node_modules/pkg/package.json": manifest({}),
			},
			{ specifier: "pkg" },
		);

		expect(entries).toStrictEqual([at("node_modules/pkg/init.luau")]);
	});

	it("should take the init.lua module of a subpath folder", ({ expect }) => {
		expect.assertions(1);

		const entries = resolveIn(
			{
				"node_modules/pkg/out/setup/init.lua": "return nil",
				"node_modules/pkg/package.json": manifest({}),
			},
			{ specifier: "pkg/out/setup" },
		);

		expect(entries).toStrictEqual([at("node_modules/pkg/out/setup/init.lua")]);
	});

	it("should throw when the main folder has no init module", ({ expect }) => {
		expect.assertions(1);

		expect(() => {
			resolveIn(
				{
					"node_modules/pkg/out/other.luau": "return nil",
					"node_modules/pkg/package.json": manifest({ main: "out" }),
				},
				{ specifier: "pkg" },
			);
		}).toThrowWithMessage(
			Error,
			'Could not resolve module "pkg": its package folder "out" has no init.luau or init.lua.',
		);
	});

	it("should resolve a wildcard subpath export", ({ expect }) => {
		expect.assertions(1);

		const entries = resolveIn(
			{
				"node_modules/pkg/package.json": manifest({
					exports: { "./*": { default: "./out/*.luau", source: "./src/*.ts" } },
				}),
			},
			{ specifier: "pkg/setup" },
		);

		expect(entries).toStrictEqual([at("node_modules/pkg/out/setup.luau")]);
	});

	it("should find a package hoisted to an ancestor node_modules folder", ({ expect }) => {
		expect.assertions(1);

		const entries = resolveIn(
			{ "node_modules/pkg/package.json": manifest({ exports: "./init.luau" }) },
			{ configDirectory: at("packages/app"), specifier: "pkg" },
		);

		expect(entries).toStrictEqual([at("node_modules/pkg/init.luau")]);
	});

	it("should walk past a package folder that has no manifest", ({ expect }) => {
		expect.assertions(1);

		const entries = resolveIn(
			{
				"node_modules/pkg/package.json": manifest({ exports: "./init.luau" }),
				"packages/app/node_modules/pkg/init.luau": "return nil",
			},
			{ configDirectory: at("packages/app"), specifier: "pkg" },
		);

		expect(entries).toStrictEqual([at("node_modules/pkg/init.luau")]);
	});

	it("should take the nearest node_modules folder first", ({ expect }) => {
		expect.assertions(1);

		const entries = resolveIn(
			{
				"node_modules/pkg/package.json": manifest({ exports: "./root.luau" }),
				"packages/app/node_modules/pkg/package.json": manifest({ exports: "./near.luau" }),
			},
			{ configDirectory: at("packages/app"), specifier: "pkg" },
		);

		expect(entries).toStrictEqual([at("packages/app/node_modules/pkg/near.luau")]);
	});

	it("should throw when the package has no file for the subpath", ({ expect }) => {
		expect.assertions(1);

		expect(() => {
			resolveIn(
				{ "node_modules/pkg/package.json": manifest({}) },
				{ specifier: "pkg/missing" },
			);
		}).toThrowWithMessage(
			Error,
			'Could not resolve module "pkg/missing": its package has no such file.',
		);
	});

	it("should throw when the package is not installed", ({ expect }) => {
		expect.assertions(1);

		expect(() => resolveIn({}, { specifier: "@scope/missing/setup" })).toThrowWithMessage(
			Error,
			'Could not resolve module "@scope/missing/setup". Ensure the package is installed.',
		);
	});

	it("should throw when the manifest is invalid", ({ expect }) => {
		expect.assertions(1);

		expect(() => {
			resolveIn(
				{ "node_modules/pkg/package.json": manifest({ main: 1 }) },
				{ specifier: "pkg" },
			);
		}).toThrowWithMessage(Error, /^Invalid package manifest .+package\.json: main must be/);
	});

	it("should throw when the exports have an invalid shape", ({ expect }) => {
		expect.assertions(1);

		expect(() => {
			resolveIn(
				{ "node_modules/pkg/package.json": manifest({ exports: { ".": 1 } }) },
				{ specifier: "pkg" },
			);
		}).toThrowWithMessage(Error, /^Invalid package manifest .+package\.json: exports/);
	});

	it("should name the manifest when it is not valid JSON", ({ expect }) => {
		expect.assertions(1);

		expect(() => {
			return resolveIn({ "node_modules/pkg/package.json": "{" }, { specifier: "pkg" });
		}).toThrow(
			expect.objectContaining({
				cause: expect.objectContaining({ name: "SyntaxError" }),
				message: `Invalid package manifest ${at("node_modules/pkg/package.json")}: not valid JSON.`,
			}),
		);
	});

	it("should give the real path after the linked path of a symlinked package", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem(
			{ "store/pkg/package.json": manifest({ exports: "./init.luau" }) },
			ROOT,
		);
		volume.mkdirSync(at("node_modules"));
		volume.symlinkSync(at("store/pkg"), at("node_modules/pkg"));

		expect(
			resolvePackageEntry({ configDirectory: ROOT, fileSystem, specifier: "pkg" }),
		).toStrictEqual([at("node_modules/pkg/init.luau"), at("store/pkg/init.luau")]);
	});
});
