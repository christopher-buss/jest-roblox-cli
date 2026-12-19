import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import { createHash } from "node:crypto";
import { describe, it } from "vitest";

import { copyIgnoreMatcher } from "#test/helpers/unit/coverage-copy-ignore.ts";
import { MANIFEST_VERSION } from "#test/helpers/unit/coverage-versions.ts";
import { posixRoot } from "#test/helpers/unit/posix-root.ts";
import type { CoverageManifest, FileOrigin } from "../coverage-data/manifest/manifest.ts";
import { computeIncrementalState } from "./shadow-incremental.ts";

function hashText(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

function nativeRecord(name: string, sourceHash: string): CoverageManifest["files"][string] {
	return {
		key: `/source/${name}.luau`,
		coverageMapPath: `/shadow/${name}.cov-map.json`,
		instrumentedLuauPath: `/shadow/${name}.luau`,
		origin: { kind: "native" },
		originalLuauPath: `/source/${name}.luau`,
		sourceHash,
		sourceMapPath: `/source/${name}.luau.map`,
		statementCount: 1,
	};
}

function manifestWith(files: CoverageManifest["files"]): CoverageManifest {
	return {
		buildId: "previous",
		files,
		generatedAt: "2026-09-08T00:00:00.000Z",
		instrumenterVersion: 0,
		luauRoots: ["/source"],
		nonInstrumentedFiles: {},
		shadowDir: "/shadow",
		version: MANIFEST_VERSION,
	};
}

describe(computeIncrementalState, () => {
	it("should report a change when a cached file's shadow output is gone", ({ expect }) => {
		expect.assertions(2);

		const { fileSystem } = createMemoryFileSystem({ "/source/init.luau": "return nil" });
		const previousManifest = manifestWith({
			"/source/init.luau": {
				key: "/source/init.luau",
				coverageMapPath: "/shadow/init.cov-map.json",
				instrumentedLuauPath: "/shadow/init.luau",
				originalLuauPath: "/source/init.luau",
				sourceHash: "unused",
				sourceMapPath: "/shadow/init.luau.map",
				statementCount: 0,
			},
		});

		const state = computeIncrementalState(
			{
				fileSystem,
				isCopyIgnored: copyIgnoreMatcher([]),
				luauRoot: posixRoot("/source"),
				previousManifest,
			},
			undefined,
		);

		expect(state.changed).toBeTrue();
		expect(state.allCached).toBeFalse();
	});

	it("should instrument again only the file whose declared origin changed", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem({
			"/shadow/a.cov-map.json": "{}",
			"/shadow/a.luau": "--",
			"/shadow/b.cov-map.json": "{}",
			"/shadow/b.luau": "--",
			"/source/a.luau": "return 1",
			"/source/b.luau": "return 2",
		});
		const previousManifest = manifestWith({
			"/source/a.luau": nativeRecord("a", hashText("return 1")),
			"/source/b.luau": nativeRecord("b", hashText("return 2")),
		});
		const current = new Map<string, FileOrigin>([
			["/source/a.luau", { kind: "native" }],
			[
				"/source/b.luau",
				{
					kind: "generated",
					sourceHash: "1",
					sourceMapHash: "2",
					sourceMapPath: "/source/b.luau.map",
					sourcePath: "/src/b.ts",
				},
			],
		]);

		const state = computeIncrementalState(
			{
				fileSystem,
				isCopyIgnored: copyIgnoreMatcher([]),
				luauRoot: posixRoot("/source"),
				origins: {
					declaredSourceOf: () => {},
					originOf: (luauPath) => current.get(luauPath),
					relativePath: (luauPath) => luauPath,
				},
				previousManifest,
			},
			undefined,
		);

		expect([...state.skipFiles]).toStrictEqual(["a.luau"]);
	});
});
