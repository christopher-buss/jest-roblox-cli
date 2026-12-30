import { assert, describe, it } from "vitest";

import type { ConfigRecord, ConfigValue } from "../config-value.ts";
import { basePathKey, type FileMerge, mergeFileLayer, mergeLayers, pickSet } from "./merge.ts";

function withoutDefault(below: ConfigValue): ConfigValue {
	assert(Array.isArray(below), "expected a list below");
	return below.filter((item) => item !== "default");
}

function wrap(below: ConfigValue): ConfigValue {
	return { wrapped: below };
}

function mergeFiles({
	base = {},
	files,
	joinsBase = [],
}: {
	base?: ConfigRecord;
	files: ReadonlyArray<ConfigRecord>;
	joinsBase?: ReadonlyArray<ReadonlyArray<string>>;
}): ConfigRecord {
	let below: FileMerge = { merged: base, set: {} };
	for (const above of files) {
		({ below } = mergeFileLayer({
			above,
			below,
			joinsBase: new Set(joinsBase.map(basePathKey)),
		}));
	}

	return pickSet(below.merged, below.set);
}

describe("merge", () => {
	describe(mergeLayers, () => {
		it("should let a later layer win over the base", ({ expect }) => {
			expect.assertions(1);

			expect(mergeLayers({ a: 1, b: 2 }, { b: 3 }, { b: 4 })).toStrictEqual({ a: 1, b: 4 });
		});

		it("should replace a list rather than join it", ({ expect }) => {
			expect.assertions(1);

			expect(mergeLayers({ roots: ["a", "b"] }, { roots: ["c"] })).toStrictEqual({
				roots: ["c"],
			});
		});

		it("should keep the value below an undefined one", ({ expect }) => {
			expect.assertions(1);

			expect(mergeLayers({ a: 1 }, { a: undefined })).toStrictEqual({ a: 1 });
		});

		it("should merge records key by key at any depth", ({ expect }) => {
			expect.assertions(1);

			expect(
				mergeLayers(
					{ outer: { inner: { a: 1, b: 1 }, keep: true } },
					{ outer: { inner: { b: 2 } } },
				),
			).toStrictEqual({ outer: { inner: { a: 1, b: 2 }, keep: true } });
		});
	});

	describe(mergeFileLayer, () => {
		it("should join a list with the list a lower file set, its own items first", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				mergeFiles({ files: [{ roots: ["a", "b"] }, { roots: ["c", "a"] }] }),
			).toStrictEqual({
				roots: ["c", "a", "a", "b"],
			});
		});

		it("should replace the base's list where the base list does not join", ({ expect }) => {
			expect.assertions(1);

			expect(
				mergeFiles({ base: { roots: ["default"] }, files: [{ roots: ["a"] }] }),
			).toStrictEqual({
				roots: ["a"],
			});
		});

		it("should join the base's list at a key path marked to join", ({ expect }) => {
			expect.assertions(1);

			expect(
				mergeFiles({
					base: { options: { ignore: ["default"] }, roots: ["default"] },
					files: [{ options: { ignore: ["a"] }, roots: ["a"] }],
					joinsBase: [["options", "ignore"]],
				}),
			).toStrictEqual({ options: { ignore: ["a", "default"] }, roots: ["a"] });
		});

		it("should hand a function value the files and base below it", ({ expect }) => {
			expect.assertions(1);

			expect(
				mergeFiles({
					base: { roots: ["default"] },
					files: [{ roots: ["a"] }, { roots: wrap }],
					joinsBase: [["roots"]],
				}),
			).toStrictEqual({ roots: { wrapped: ["a", "default"] } });
		});

		it("should let a function value replace the value below it", ({ expect }) => {
			expect.assertions(1);

			expect(
				mergeFiles({
					base: { roots: ["default"] },
					files: [{ roots: ["a"] }, { roots: withoutDefault }, { roots: ["b"] }],
					joinsBase: [["roots"]],
				}),
			).toStrictEqual({ roots: ["b", "a"] });
		});

		it("should hand a nested function value the nested value below it", ({ expect }) => {
			expect.assertions(1);

			expect(
				mergeFiles({
					base: { options: { depth: 1, keep: "yes" } },
					files: [{ options: { depth: wrap } }],
				}),
			).toStrictEqual({ options: { depth: { wrapped: 1 } } });
		});

		it("should give the resolved layer the file's own values", ({ expect }) => {
			expect.assertions(1);

			expect(
				mergeFileLayer({
					above: { label: wrap, roots: ["a"], threshold: undefined },
					below: { merged: { label: "x", roots: ["b"], threshold: 1 }, set: {} },
					joinsBase: new Set(),
				}).resolved,
			).toStrictEqual({ label: { wrapped: "x" }, roots: ["a"] });
		});

		it("should keep the value below an undefined one", ({ expect }) => {
			expect.assertions(1);

			expect(mergeFiles({ files: [{ a: 1 }, { a: undefined }] })).toStrictEqual({ a: 1 });
		});

		it("should take a record whole when nothing record-shaped is below it", ({ expect }) => {
			expect.assertions(1);

			expect(
				mergeFiles({ files: [{ options: 3 }, { options: { depth: 1 } }] }),
			).toStrictEqual({
				options: { depth: 1 },
			});
		});

		it("should join lists inside a record a lower file set whole", ({ expect }) => {
			expect.assertions(1);

			expect(
				mergeFiles({
					files: [{ options: () => ({ tags: ["a"] }) }, { options: { tags: ["b"] } }],
				}),
			).toStrictEqual({ options: { tags: ["b", "a"] } });
		});

		it("should keep every key of a record a lower file set whole", ({ expect }) => {
			expect.assertions(1);

			expect(
				mergeFiles({
					files: [
						{ options: () => ({ depth: 1, keep: "yes" }) },
						{ options: { depth: 2 } },
					],
				}),
			).toStrictEqual({ options: { depth: 2, keep: "yes" } });
		});

		it("should leave out the base keys no file sets", ({ expect }) => {
			expect.assertions(1);

			expect(
				mergeFiles({
					base: { label: "default", options: { depth: 1, keep: "yes" } },
					files: [{ options: { depth: 2 } }],
				}),
			).toStrictEqual({ options: { depth: 2 } });
		});
	});

	describe("mergeLayers on untyped records", () => {
		it("should hand a function value the value below it", ({ expect }) => {
			expect.assertions(1);

			expect(mergeLayers<ConfigRecord>({ roots: ["a"] }, { roots: wrap })).toStrictEqual({
				roots: { wrapped: ["a"] },
			});
		});

		it("should take a record whole where the value below is not a record", ({ expect }) => {
			expect.assertions(1);

			expect(
				mergeLayers<ConfigRecord>({ options: 3 }, { options: { depth: 1 } }),
			).toStrictEqual({
				options: { depth: 1 },
			});
		});

		it("should keep keys only the lower record holds", ({ expect }) => {
			expect.assertions(1);

			expect(mergeLayers<ConfigRecord>({ a: 1 }, { b: 2 })).toStrictEqual({ a: 1, b: 2 });
		});
	});
});
