import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import { describe, it, vi } from "vitest";

import { AUTHORED_FIXTURES } from "#test/helpers/unit/authored-fixtures.ts";
import { copyIgnoreMatcher } from "#test/helpers/unit/coverage-copy-ignore.ts";
import { MANIFEST_VERSION } from "#test/helpers/unit/coverage-versions.ts";
import { posixRoot } from "#test/helpers/unit/posix-root.ts";
import type { CoverageManifest, FileOrigin } from "../coverage-data/manifest/manifest.ts";
import { prepareShadowRoot } from "./shadow-root.ts";

function manifestFrom(result: ReturnType<typeof prepareShadowRoot>): CoverageManifest {
	return {
		buildId: "previous",
		files: result.files,
		generatedAt: "2026-09-08T00:00:00.000Z",
		instrumenterVersion: 0,
		luauRoots: [posixRoot(".")],
		nonInstrumentedFiles: result.nonInstrumentedFiles,
		shadowDir: "/shadow",
		version: MANIFEST_VERSION,
	};
}

describe(prepareShadowRoot, () => {
	it("should avoid an eager source scan when coverage is not narrowed", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem({
			"/source/init.spec.luau": "return nil",
		});
		const readdir = vi.spyOn(fileSystem, "readdirSync");

		prepareShadowRoot({
			fileSystem,
			instrumenter: () => ({}),
			isCopyIgnored: copyIgnoreMatcher([]),
			luauRoot: posixRoot("/source"),
			shadowDir: "/shadow",
			useIncremental: false,
		});

		expect(readdir.mock.calls.filter(([directory]) => directory === "/source")).toHaveLength(1);
	});

	it("should key an instrumented file and a mirrored one alike under a current-directory root", ({
		expect,
	}) => {
		expect.assertions(3);

		const { fileSystem } = createMemoryFileSystem({
			"init.luau": "local x = 1\n",
			"init.spec.luau": "return nil\n",
		});

		const result = prepareShadowRoot({
			fileSystem,
			isCopyIgnored: copyIgnoreMatcher([]),
			luauRoot: posixRoot("."),
			shadowDir: "/shadow",
			useIncremental: false,
		});

		expect(Object.keys(result.files)).toStrictEqual(["init.luau"]);
		expect(Object.keys(result.nonInstrumentedFiles)).toStrictEqual(["init.spec.luau"]);
		expect(result.changed).toBeTrue();
	});

	it("should record each declared origin and point a generated file at its declared map", ({
		expect,
	}) => {
		expect.assertions(3);

		const compiled = AUTHORED_FIXTURES.sloptor.authored;
		const { fileSystem } = createMemoryFileSystem({
			"generated.luau": compiled.luau,
			"maps/generated.map": compiled.map,
			"native.luau": "local y = 2\n",
			"src/generated.ts": compiled.source,
			"undeclared.luau": "local z = 3\n",
		});
		const generated = {
			kind: "generated",
			sourceHash: "1",
			sourceMapHash: "2",
			sourceMapPath: "maps/generated.map",
			sourcePath: "src/generated.ts",
		} satisfies FileOrigin;
		const declared = new Map<string, FileOrigin>([
			["generated.luau", generated],
			["native.luau", { kind: "native" }],
		]);

		const { files } = prepareShadowRoot({
			fileSystem,
			isCopyIgnored: copyIgnoreMatcher([]),
			luauRoot: posixRoot("."),
			origins: {
				declaredSourceOf: () => {},
				originOf: (luauPath) => declared.get(luauPath),
				relativePath: (luauPath) => luauPath,
			},
			shadowDir: "/shadow",
			useIncremental: false,
		});

		expect(files["generated.luau"]).toMatchObject({
			origin: generated,
			sourceMapPath: "maps/generated.map",
		});
		expect(files["native.luau"]).toMatchObject({
			origin: { kind: "native" },
			sourceMapPath: "native.luau.map",
		});
		expect(files["undeclared.luau"]).not.toHaveProperty("origin");
	});

	it("should carry a native twin forward, without its origin, when the declaration goes away", ({
		expect,
	}) => {
		expect.assertions(3);

		const { fileSystem } = createMemoryFileSystem({ "native.luau": "local y = 2\n" });
		const options = {
			fileSystem,
			isCopyIgnored: copyIgnoreMatcher([]),
			luauRoot: posixRoot("."),
			shadowDir: "/shadow",
		};
		const first = prepareShadowRoot({
			...options,
			origins: {
				declaredSourceOf: () => {},
				originOf: () => ({ kind: "native" }),
				relativePath: (luauPath) => luauPath,
			},
			useIncremental: false,
		});
		const writes = vi.spyOn(fileSystem, "writeFileSync");

		const second = prepareShadowRoot({
			...options,
			previousManifest: manifestFrom(first),
			useIncremental: true,
		});

		expect(first.files["native.luau"]).toHaveProperty("origin", { kind: "native" });
		expect(second.files["native.luau"]).not.toHaveProperty("origin");
		expect(writes).not.toHaveBeenCalled();
	});

	it("should mirror only the twin a narrower universe leaves out", ({ expect }) => {
		expect.assertions(4);

		const { fileSystem, volume } = createMemoryFileSystem({
			"kept.luau": "local kept = 1\n",
			"left.luau": "local left = 2\n",
		});
		const options = {
			fileSystem,
			isCopyIgnored: copyIgnoreMatcher([]),
			luauRoot: posixRoot("."),
			shadowDir: "/shadow",
		};
		const first = prepareShadowRoot({ ...options, useIncremental: false });
		const leftMap = first.files["left.luau"]!.coverageMapPath;
		const writes = vi.spyOn(fileSystem, "writeFileSync");

		const second = prepareShadowRoot({
			...options,
			previousManifest: manifestFrom(first),
			universe: { digest: "narrow", includes: (luauPath) => luauPath === "kept.luau" },
			useIncremental: true,
		});

		expect(Object.keys(second.files)).toStrictEqual(["kept.luau"]);
		expect(volume.readFileSync("/shadow/left.luau", "utf-8")).toBe("local left = 2\n");
		expect(volume.existsSync(leftMap)).toBeFalse();
		expect(writes.mock.calls.map(([filePath]) => String(filePath))).toStrictEqual([
			"/shadow/left.luau",
		]);
	});

	it("should carry cached records forward when a new source appears without a universe", ({
		expect,
	}) => {
		expect.assertions(2);

		const { fileSystem, volume } = createMemoryFileSystem({
			"cached.luau": "local cached = true\n",
		});
		const options = {
			fileSystem,
			isCopyIgnored: copyIgnoreMatcher([]),
			luauRoot: posixRoot("."),
			shadowDir: "/shadow",
		};
		const first = prepareShadowRoot({ ...options, useIncremental: false });
		volume.writeFileSync("new.luau", "local added = true\n");

		const second = prepareShadowRoot({
			...options,
			previousManifest: manifestFrom(first),
			useIncremental: true,
		});

		expect(Object.keys(second.files).sort()).toStrictEqual(["cached.luau", "new.luau"]);
		expect(second.changed).toBeTrue();
	});

	it("should report an unchanged full-cache mirror as unchanged", ({ expect }) => {
		expect.assertions(2);

		const { fileSystem } = createMemoryFileSystem({
			"init.luau": "local x = 1\n",
			"init.spec.luau": "return nil\n",
		});
		const options = {
			fileSystem,
			isCopyIgnored: copyIgnoreMatcher([]),
			luauRoot: posixRoot("."),
			shadowDir: "/shadow",
		};
		const first = prepareShadowRoot({ ...options, useIncremental: false });

		const second = prepareShadowRoot({
			...options,
			previousManifest: manifestFrom(first),
			useIncremental: true,
		});

		expect(second.nonInstrumentedFiles["init.spec.luau"]).toBe(
			first.nonInstrumentedFiles["init.spec.luau"],
		);
		expect(second.changed).toBeFalse();
	});

	it("should report an edited mirrored file in a full-cache run as changed", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem({
			"init.luau": "local x = 1\n",
			"init.spec.luau": "return nil\n",
		});
		const options = {
			fileSystem,
			isCopyIgnored: copyIgnoreMatcher([]),
			luauRoot: posixRoot("."),
			shadowDir: "/shadow",
		};
		const first = prepareShadowRoot({ ...options, useIncremental: false });
		volume.writeFileSync("init.spec.luau", "return 1\n");

		const second = prepareShadowRoot({
			...options,
			previousManifest: manifestFrom(first),
			useIncremental: true,
		});

		expect(second.changed).toBeTrue();
	});

	it("should report a deleted source when its shadow artifacts are already absent", ({
		expect,
	}) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem({ "init.luau": "local x = 1\n" });
		const options = {
			fileSystem,
			isCopyIgnored: copyIgnoreMatcher([]),
			luauRoot: posixRoot("."),
			shadowDir: "/shadow",
		};
		const first = prepareShadowRoot({ ...options, useIncremental: false });
		const record = first.files["init.luau"]!;
		volume.unlinkSync("init.luau");
		volume.unlinkSync(record.instrumentedLuauPath);
		volume.unlinkSync(record.coverageMapPath);

		const second = prepareShadowRoot({
			...options,
			previousManifest: manifestFrom(first),
			useIncremental: true,
		});

		expect(second.changed).toBeTrue();
	});

	it.for([
		{ edited: ["init.spec.luau"], run: "full-cache" },
		{ edited: ["init.luau", "init.spec.luau"], run: "incremental" },
	])(
		"should reconcile shadows when sync already reports a change on the $run path",
		({ edited }, { expect }) => {
			expect.assertions(2);

			const { fileSystem, volume } = createMemoryFileSystem({
				"init.luau": "local x = 1\n",
				"init.spec.luau": "return nil\n",
			});
			const options = {
				fileSystem,
				isCopyIgnored: copyIgnoreMatcher([]),
				luauRoot: posixRoot("."),
				shadowDir: "/shadow",
			};
			const first = prepareShadowRoot({ ...options, useIncremental: false });
			for (const file of edited) {
				volume.writeFileSync(file, "return 1\n");
			}

			volume.writeFileSync("/shadow/stray.luau", "return nil\n");

			const second = prepareShadowRoot({
				...options,
				previousManifest: manifestFrom(first),
				useIncremental: true,
			});

			expect(second.changed).toBeTrue();
			expect(volume.existsSync("/shadow/stray.luau")).toBeFalse();
		},
	);
});
