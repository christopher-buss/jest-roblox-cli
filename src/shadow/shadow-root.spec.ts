import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import { describe, it, vi } from "vitest";

import { copyIgnoreMatcher } from "#test/helpers/unit/coverage-copy-ignore.ts";
import { MANIFEST_VERSION } from "#test/helpers/unit/coverage-versions.ts";
import { posixRoot } from "#test/helpers/unit/posix-root.ts";
import type { CoverageManifest } from "../coverage-data/manifest/manifest.ts";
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
