import * as path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";

import { posixPath } from "#test/helpers/posix-path.ts";
import type { MappedCoverageResult, MappedFileCoverage } from "../coverage-report/mapper/mapper.ts";
import {
	coverageIgnoreMatcher,
	coverageKeyOf,
	createCoverageUniverseMatcher,
	filterCoverageUniverse,
	narrowCoverageToFiles,
	resolveUniverseAnchor,
} from "./coverage-universe.ts";

function mappedFile(filePath: string): MappedFileCoverage {
	return {
		b: {},
		branchMap: {},
		f: {},
		fnMap: {},
		path: filePath,
		s: { "0": 0 },
		statementMap: { "0": { end: { column: 1, line: 1 }, start: { column: 0, line: 1 } } },
	};
}

function resultFor(...filePaths: Array<string>): MappedCoverageResult {
	const files: Record<string, MappedFileCoverage> = {};
	for (const filePath of filePaths) {
		files[filePath] = mappedFile(filePath);
	}

	return { files };
}

function keys(result: MappedCoverageResult): Array<string> {
	return Object.keys(result.files).sort();
}

function missingRealpath(file: string): string {
	throw new Error(`ENOENT: ${file}`);
}

describe("coverage-universe", () => {
	describe(coverageKeyOf, () => {
		it("should keep absolute POSIX and drive-letter keys", ({ expect }) => {
			expect.assertions(2);

			expect(coverageKeyOf("/repo/src/a.ts", "/elsewhere")).toBe("/repo/src/a.ts");
			expect(coverageKeyOf("D:\\repo\\src\\a.ts", "/elsewhere")).toBe("D:/repo/src/a.ts");
		});

		it("should join a relative path onto the base", ({ expect }) => {
			expect.assertions(1);

			expect(coverageKeyOf("src\\a.ts", "D:\\repo")).toBe("D:/repo/src/a.ts");
		});
	});

	describe(coverageIgnoreMatcher, () => {
		it("should match a pattern anywhere in the path", ({ expect }) => {
			expect.assertions(2);

			const isIgnored = coverageIgnoreMatcher(["node_modules"]);

			expect(isIgnored("src/node_modules/a.luau")).toBeTrue();
			expect(isIgnored("src/a.luau")).toBeFalse();
		});
	});

	describe(filterCoverageUniverse, () => {
		it("should apply ignores with an empty include", ({ expect }) => {
			expect.assertions(1);

			const filtered = filterCoverageUniverse(
				resultFor("src/a.ts", "src/a.client.ts", "src/ignored.ts"),
				{ ignore: ["**/ignored.ts"], include: [] },
			);

			expect(keys(filtered)).toStrictEqual(["src/a.ts"]);
		});

		it("should drop a file matching an ignore pattern", ({ expect }) => {
			expect.assertions(1);

			const filtered = filterCoverageUniverse(
				resultFor("src/foo/index.ts", "src/foo/player.ts"),
				{
					ignore: ["**/index.ts"],
				},
			);

			expect(keys(filtered)).toStrictEqual(["src/foo/player.ts"]);
		});

		it("should match ignore patterns by substring like Jest", ({ expect }) => {
			expect.assertions(1);

			const filtered = filterCoverageUniverse(resultFor("src/foo/index.ts"), {
				ignore: ["index.ts"],
			});

			expect(keys(filtered)).toStrictEqual([]);
		});

		it("should keep files that match no ignore pattern", ({ expect }) => {
			expect.assertions(1);

			const filtered = filterCoverageUniverse(resultFor("src/foo/init.ts"), {
				ignore: ["**/index.ts"],
			});

			expect(keys(filtered)).toStrictEqual(["src/foo/init.ts"]);
		});

		it("should treat a leading bang in an ignore pattern literally", ({ expect }) => {
			expect.assertions(1);

			const filtered = filterCoverageUniverse(resultFor("src/!generated.ts", "src/main.ts"), {
				ignore: ["!generated.ts"],
			});

			expect(keys(filtered)).toStrictEqual(["src/main.ts"]);
		});

		it("should keep only files matching the include globs", ({ expect }) => {
			expect.assertions(1);

			const filtered = filterCoverageUniverse(resultFor("src/a.ts", "lib/b.ts"), {
				include: ["src/**/*.ts"],
			});

			expect(keys(filtered)).toStrictEqual(["src/a.ts"]);
		});

		it("should match slash-free include globs by basename", ({ expect }) => {
			expect.assertions(1);

			const filtered = filterCoverageUniverse(
				resultFor("src/foo/player.ts", "src/foo/enemy.ts"),
				{
					include: ["player.ts"],
				},
			);

			expect(keys(filtered)).toStrictEqual(["src/foo/player.ts"]);
		});

		it("should combine path and basename include globs", ({ expect }) => {
			expect.assertions(1);

			const filtered = filterCoverageUniverse(
				resultFor("src/player.ts", "lib/player.ts", "lib/enemy.ts"),
				{ include: ["src/**/*.ts", "player.ts"] },
			);

			expect(keys(filtered)).toStrictEqual(["lib/player.ts", "src/player.ts"]);
		});

		it("should relativize absolute file paths against the cwd before matching", ({
			expect,
		}) => {
			expect.assertions(1);

			const absolutePath = path.join(process.cwd(), "src/foo/index.ts");
			const filtered = filterCoverageUniverse(resultFor(absolutePath), {
				ignore: ["**/index.ts"],
			});

			expect(keys(filtered)).toStrictEqual([]);
		});

		it.for([undefined, []])(
			"should drop only entry scripts when the include list is %j",
			(include, { expect }) => {
				expect.assertions(1);

				const filtered = filterCoverageUniverse(
					resultFor("src/a.ts", "src/a.client.ts", "src/b.server.luau"),
					{ include },
				);

				expect(keys(filtered)).toStrictEqual(["src/a.ts"]);
			},
		);

		it("should drop files matching a negated include glob", ({ expect }) => {
			expect.assertions(1);

			const filtered = filterCoverageUniverse(resultFor("src/a.ts", "src/a.spec.ts"), {
				include: ["src/**/*.ts", "!**/*.spec.ts"],
			});

			expect(keys(filtered)).toStrictEqual(["src/a.ts"]);
		});

		it("should keep every other file when the include globs only negate", ({ expect }) => {
			expect.assertions(1);

			const filtered = filterCoverageUniverse(resultFor("src/a.ts", "src/a.spec.ts"), {
				include: ["!**/*.spec.ts"],
			});

			expect(keys(filtered)).toStrictEqual(["src/a.ts"]);
		});

		it("should treat bangs after the first include negation literally", ({ expect }) => {
			expect.assertions(1);

			const filtered = filterCoverageUniverse(resultFor("src/!generated.ts", "src/main.ts"), {
				include: ["**/*.ts", "!!generated.ts"],
			});

			expect(keys(filtered)).toStrictEqual(["src/main.ts"]);
		});

		it("should drop a file that is included but also ignored", ({ expect }) => {
			expect.assertions(1);

			const filtered = filterCoverageUniverse(
				resultFor("src/foo/index.ts", "src/foo/player.ts"),
				{
					ignore: ["**/index.ts"],
					include: ["src/**/*.ts"],
				},
			);

			expect(keys(filtered)).toStrictEqual(["src/foo/player.ts"]);
		});

		it("should match include globs against the given rootDir, not the cwd", ({ expect }) => {
			expect.assertions(1);

			const packageRoot = path.join(process.cwd(), "packages/foo");
			const own = path.join(packageRoot, "src/a.ts");
			const sibling = path.join(process.cwd(), "packages/bar/src/b.ts");

			const filtered = filterCoverageUniverse(resultFor(own, sibling), {
				include: ["src/**/*.ts"],
				rootDir: packageRoot,
			});

			expect(keys(filtered)).toStrictEqual([own]);
		});

		it("should anchor on a rootDir that is absolute for another host", ({ expect }) => {
			expect.assertions(1);

			const packageRoot = "D:/repo/packages/foo";
			const own = "D:/repo/packages/foo/src/a.ts";
			const sibling = "D:/repo/packages/bar/src/b.ts";

			const filtered = filterCoverageUniverse(resultFor(own, sibling), {
				include: ["src/**/*.ts"],
				rootDir: packageRoot,
			});

			expect(keys(filtered)).toStrictEqual([own]);
		});

		it("should return every file when neither include nor ignore is given", ({ expect }) => {
			expect.assertions(1);

			const filtered = filterCoverageUniverse(
				resultFor("src/a.ts", "src/b.ts", "src/unlisted.ts"),
				{},
			);

			expect(keys(filtered)).toStrictEqual(["src/a.ts", "src/b.ts", "src/unlisted.ts"]);
		});
	});

	describe(narrowCoverageToFiles, () => {
		it("should keep only the named files, keyed absolute or cwd-relative", ({ expect }) => {
			expect.assertions(1);

			const absolute = path.join(process.cwd(), "src/absolute.ts");
			const narrowed = narrowCoverageToFiles({
				files: [
					absolute.replaceAll("\\", "/"),
					path.join(process.cwd(), "src/relative.ts"),
					path.join(process.cwd(), "src/deleted.ts"),
				],
				mapped: resultFor(absolute, "src/relative.ts", "src/untouched.ts"),
				realpath: missingRealpath,
			});

			expect(keys(narrowed)).toStrictEqual([absolute, "src/relative.ts"].sort());
		});

		it("should match a named file and a key that spell one real path two ways", ({
			expect,
		}) => {
			expect.assertions(1);

			const narrowed = narrowCoverageToFiles({
				files: ["D:/Repo/src/changed.ts"],
				mapped: resultFor("d:/repo/src/changed.ts", "d:/repo/src/untouched.ts"),
				realpath: (file) => file.toLowerCase(),
			});

			expect(keys(narrowed)).toStrictEqual(["d:/repo/src/changed.ts"]);
		});

		it("should keep no file when no named file is in the universe", ({ expect }) => {
			expect.assertions(1);

			const narrowed = narrowCoverageToFiles({
				files: [path.join(process.cwd(), "src/a.spec.ts")],
				mapped: resultFor("src/a.ts"),
				realpath: missingRealpath,
			});

			expect(keys(narrowed)).toStrictEqual([]);
		});
	});

	describe(createCoverageUniverseMatcher, () => {
		it.for([undefined, [], ["**/generated/**"]])(
			"should exclude scripts by default independently of ignore patterns %j",
			(ignore, { expect }) => {
				expect.assertions(2);

				const files = [
					"src/main.ts",
					"src/start.client.ts",
					"src/start.server.ts",
					"out/start.client.luau",
					"out/start.server.luau",
					"out/start.client.lua",
					"out/start.server.lua",
					"out/init.client.luau",
					"out/init.server.luau",
					"src/client/main.ts",
					"src/server/main.ts",
				];
				const filter = { ignore };

				expect(files.filter(createCoverageUniverseMatcher(filter))).toStrictEqual([
					"src/main.ts",
					"src/client/main.ts",
					"src/server/main.ts",
				]);
				expect(keys(filterCoverageUniverse(resultFor(...files), filter))).toStrictEqual([
					"src/client/main.ts",
					"src/main.ts",
					"src/server/main.ts",
				]);
			},
		);

		it.for([["**/*"], ["!**/generated/**"]])(
			"should let explicit include globs select scripts %j",
			(include, { expect }) => {
				expect.assertions(2);

				const files = ["src/start.client.ts", "out/init.server.luau"];

				expect(files.filter(createCoverageUniverseMatcher({ include }))).toStrictEqual(
					files,
				);
				expect(
					keys(filterCoverageUniverse(resultFor(...files), { include })),
				).toStrictEqual(files.toSorted());
			},
		);

		it("should make absent and empty ignore lists select the same files", ({ expect }) => {
			expect.assertions(1);

			const withoutIgnore = createCoverageUniverseMatcher({ include: ["src/**/*.ts"] });
			const withEmptyIgnore = createCoverageUniverseMatcher({
				ignore: [],
				include: ["src/**/*.ts"],
			});

			expect([withoutIgnore("src/a.ts"), withEmptyIgnore("src/a.ts")]).toStrictEqual([
				true,
				true,
			]);
		});

		it("should apply empty, path, basename, negated, and ignore patterns exactly", ({
			expect,
		}) => {
			expect.assertions(1);

			const cases = [
				{ filePath: "src/a.ts", filter: {}, included: true },
				{ filePath: "src/a.ts", filter: { include: [] }, included: true },
				{ filePath: "src/a.ts", filter: { ignore: [] }, included: true },
				{ filePath: "src/a.ts", filter: { include: ["src/**/*.ts"] }, included: true },
				{ filePath: "lib/a.ts", filter: { include: ["src/**/*.ts"] }, included: false },
				{ filePath: "src/a.ts", filter: { include: ["a.ts"] }, included: true },
				{ filePath: "src/a.ts", filter: { include: ["b.ts"] }, included: false },
				{
					filePath: "src/a.spec.ts",
					filter: { include: ["src/**/*.ts", "!**/*.spec.ts"] },
					included: false,
				},
				{
					filePath: "src/a.ts",
					filter: { include: ["src/**/*.ts", "!**/*.spec.ts"] },
					included: true,
				},
				{ filePath: "src/index.ts", filter: { ignore: ["index.ts"] }, included: false },
				{ filePath: "src/main.ts", filter: { ignore: ["index.ts"] }, included: true },
			];

			expect(
				cases.map(({ filePath, filter, included }) => {
					return {
						actual: createCoverageUniverseMatcher(filter)(filePath),
						expected: included,
						filePath,
					};
				}),
			).toStrictEqual(
				cases.map(({ filePath, included }) => {
					return {
						actual: included,
						expected: included,
						filePath,
					};
				}),
			);
		});
	});

	describe(resolveUniverseAnchor, () => {
		function anchorFor(rootDirectory?: string): string {
			return resolveUniverseAnchor(rootDirectory);
		}

		it("should keep a windows absolute rootDir whole on any host", ({ expect }) => {
			expect.assertions(1);

			expect(anchorFor("D:\\repo\\packages\\foo")).toBe("D:/repo/packages/foo");
		});

		it("should keep a posix absolute rootDir whole", ({ expect }) => {
			expect.assertions(1);

			expect(anchorFor("/repo/packages/foo")).toBe("/repo/packages/foo");
		});

		it("should drop a trailing slash so the anchor is a clean prefix", ({ expect }) => {
			expect.assertions(1);

			expect(anchorFor("/repo/packages/foo/")).toBe("/repo/packages/foo");
		});

		it("should read a relative rootDir against the cwd", ({ expect }) => {
			expect.assertions(1);

			expect(anchorFor("packages/foo")).toBe(
				path.posix.join(posixPath(process.cwd()), "packages/foo"),
			);
		});
	});
});
