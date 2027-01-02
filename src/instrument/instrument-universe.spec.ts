import type { MemoryVolume } from "@isentinel/dev-vitest-utils";
import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import * as path from "node:path";
import process from "node:process";
import { assert, describe, it } from "vitest";

import { posixPath } from "#test/helpers/posix-path.ts";
import type { CoverageUniverseFilter } from "../coverage-data/coverage-universe.ts";
import type { FileOrigin } from "../coverage-data/manifest/manifest.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import type { FileOriginResolver } from "./file-origin.ts";
import { createInstrumentUniverse, type InstrumentUniverse } from "./instrument-universe.ts";

const CWD = posixPath(process.cwd());
const PACKAGE_ROOT = posixPath(path.resolve("/repo/packages/foo"));

function under(relativePath: string): string {
	return path.posix.join(CWD, relativePath);
}

function universeFor(fileSystem: FileSystem, filter: CoverageUniverseFilter): InstrumentUniverse {
	const universe = createInstrumentUniverse(filter, fileSystem);
	assert(universe !== undefined, "expected the filter to narrow the universe");
	return universe;
}

function writeSourceMap(
	volume: MemoryVolume,
	{ contents, luauPath }: { contents: string; luauPath: string },
): void {
	volume.mkdirSync(path.posix.dirname(luauPath), { recursive: true });
	volume.writeFileSync(luauPath, "return nil\n");
	volume.writeFileSync(`${luauPath}.map`, contents);
}

function writeCompiled(
	volume: MemoryVolume,
	{ luauRelative, sources }: { luauRelative: string; sources?: Array<string> | undefined },
): string {
	const luauPath = under(luauRelative);
	if (sources === undefined) {
		volume.mkdirSync(path.posix.dirname(luauPath), { recursive: true });
		volume.writeFileSync(luauPath, "return nil\n");
		return luauPath;
	}

	writeSourceMap(volume, {
		contents: JSON.stringify({ mappings: "", sources, version: 3 }),
		luauPath,
	});
	return luauPath;
}

describe(createInstrumentUniverse, () => {
	it.for([{}, { include: [] }, { ignore: ["**/generated/**"] }])(
		"should leave instrumentation unrestricted without an include list %j",
		(filter, { expect }) => {
			expect.assertions(1);

			expect(
				createInstrumentUniverse(filter, createMemoryFileSystem().fileSystem),
			).toBeUndefined();
		},
	);

	it("should instrument a file whose source map points at an included source", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem();

		const luauPath = writeCompiled(volume, {
			luauRelative: "out/ecs/systems/move.luau",
			sources: [under("src/ecs/systems/move.ts")],
		});

		expect(
			universeFor(fileSystem, { include: ["src/ecs/**/*.ts"] }).includes(luauPath),
		).toBeTrue();
	});

	it("should skip a file whose source map points outside the universe", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem();

		const luauPath = writeCompiled(volume, {
			luauRelative: "out/ui/button.luau",
			sources: [under("src/ui/button.ts")],
		});

		expect(
			universeFor(fileSystem, { include: ["src/ecs/**/*.ts"] }).includes(luauPath),
		).toBeFalse();
	});

	it("should honor a negated include pattern", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem();

		const luauPath = writeCompiled(volume, {
			luauRelative: "out/ecs/components/health.luau",
			sources: [under("src/ecs/components/health.ts")],
		});
		const universe = universeFor(fileSystem, {
			include: ["src/ecs/**/*.ts", "!src/ecs/components/**"],
		});

		expect(universe.includes(luauPath)).toBeFalse();
	});

	it("should apply ignore patterns alongside the include globs", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem();

		const luauPath = writeCompiled(volume, {
			luauRelative: "out/ecs/index.luau",
			sources: [under("src/ecs/index.ts")],
		});
		const universe = universeFor(fileSystem, {
			ignore: ["index.ts"],
			include: ["src/ecs/**/*.ts"],
		});

		expect(universe.includes(luauPath)).toBeFalse();
	});

	it("should resolve a relative source entry against the source map's directory", ({
		expect,
	}) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem();

		const luauPath = writeCompiled(volume, {
			luauRelative: "out/ecs/systems/move.luau",
			sources: ["../../../src/ecs/systems/move.ts"],
		});

		expect(
			universeFor(fileSystem, { include: ["src/ecs/**/*.ts"] }).includes(luauPath),
		).toBeTrue();
	});

	it("should keep a file when any of its sources is in the universe", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem();

		const luauPath = writeCompiled(volume, {
			luauRelative: "out/bundle.luau",
			sources: [under("src/ui/button.ts"), under("src/ecs/systems/move.ts")],
		});

		expect(
			universeFor(fileSystem, { include: ["src/ecs/**/*.ts"] }).includes(luauPath),
		).toBeTrue();
	});

	it("should keep the first decision when a source map changes during a run", ({ expect }) => {
		expect.assertions(2);

		const { fileSystem, volume } = createMemoryFileSystem();
		const luauPath = writeCompiled(volume, {
			luauRelative: "out/ecs/systems/move.luau",
			sources: [under("src/ecs/systems/move.ts")],
		});
		const universe = universeFor(fileSystem, { include: ["src/ecs/**/*.ts"] });

		expect(universe.includes(luauPath)).toBeTrue();

		writeSourceMap(volume, {
			contents: JSON.stringify({
				mappings: "",
				sources: [under("src/ui/button.ts")],
				version: 3,
			}),
			luauPath,
		});

		expect(universe.includes(luauPath)).toBeTrue();
	});

	it("should match the Luau path itself when no source map exists", ({ expect }) => {
		expect.assertions(2);

		const { fileSystem, volume } = createMemoryFileSystem();

		const covered = writeCompiled(volume, { luauRelative: "src/ecs/systems/move.luau" });
		const uncovered = writeCompiled(volume, { luauRelative: "src/ui/button.luau" });
		const universe = universeFor(fileSystem, { include: ["src/ecs/**/*.luau"] });

		expect(universe.includes(covered)).toBeTrue();
		expect(universe.includes(uncovered)).toBeFalse();
	});

	it("should instrument a file whose source map cannot be read as JSON", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem();

		const luauPath = under("out/ecs/systems/move.luau");
		writeSourceMap(volume, { contents: "{ not json", luauPath });

		expect(
			universeFor(fileSystem, { include: ["src/ecs/**/*.ts"] }).includes(luauPath),
		).toBeTrue();
	});

	it("should instrument a file whose source map is not an object", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem();

		const luauPath = under("out/ecs/systems/move.luau");
		writeSourceMap(volume, { contents: "[]", luauPath });

		expect(
			universeFor(fileSystem, { include: ["src/ecs/**/*.ts"] }).includes(luauPath),
		).toBeTrue();
	});

	it("should instrument a file whose source map declares no usable sources", ({ expect }) => {
		expect.assertions(3);

		const { fileSystem, volume } = createMemoryFileSystem();

		const missing = under("out/ecs/a.luau");
		const empty = under("out/ecs/b.luau");
		const nonString = under("out/ecs/c.luau");
		writeSourceMap(volume, {
			contents: JSON.stringify({ mappings: "", version: 3 }),
			luauPath: missing,
		});
		writeSourceMap(volume, {
			contents: JSON.stringify({ mappings: "", sources: [], version: 3 }),
			luauPath: empty,
		});
		writeSourceMap(volume, {
			contents: JSON.stringify({ mappings: "", sources: [7], version: 3 }),
			luauPath: nonString,
		});
		const universe = universeFor(fileSystem, { include: ["src/ecs/**/*.ts"] });

		expect(universe.includes(missing)).toBeTrue();
		expect(universe.includes(empty)).toBeTrue();
		expect(universe.includes(nonString)).toBeTrue();
	});

	it("should instrument a file whose source map exists but cannot be read", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem();

		const luauPath = under("out/ecs/systems/move.luau");
		volume.mkdirSync(path.posix.dirname(luauPath), { recursive: true });
		volume.writeFileSync(luauPath, "return nil\n");
		volume.mkdirSync(`${luauPath}.map`);

		expect(
			universeFor(fileSystem, { include: ["src/ecs/**/*.ts"] }).includes(luauPath),
		).toBeTrue();
	});

	it("should match include globs against the given rootDir", ({ expect }) => {
		expect.assertions(2);

		const { fileSystem, volume } = createMemoryFileSystem();

		const luauPath = path.posix.join(PACKAGE_ROOT, "out/ecs/move.luau");
		writeSourceMap(volume, {
			contents: JSON.stringify({
				mappings: "",
				sources: [path.posix.join(PACKAGE_ROOT, "src/ecs/move.ts")],
				version: 3,
			}),
			luauPath,
		});

		expect(
			universeFor(fileSystem, { include: ["src/**/*.ts"], rootDir: PACKAGE_ROOT }).includes(
				luauPath,
			),
		).toBeTrue();
		expect(
			universeFor(fileSystem, { include: ["src/**/*.ts"] }).includes(luauPath),
		).toBeFalse();
	});

	it("should digest the same universe however the globs are ordered", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();

		const forward = universeFor(fileSystem, { include: ["a/**/*.ts", "b/**/*.ts"] });
		const reversed = universeFor(fileSystem, { include: ["b/**/*.ts", "a/**/*.ts"] });

		expect(forward.digest).toBe(reversed.digest);
	});

	it("should digest the patterns that define the universe", ({ expect }) => {
		expect.assertions(2);

		const { fileSystem } = createMemoryFileSystem();

		const first = universeFor(fileSystem, { include: ["src/ecs/**/*.ts"] });
		const same = universeFor(fileSystem, { include: ["src/ecs/**/*.ts"] });
		const other = universeFor(fileSystem, { include: ["src/ui/**/*.ts"] });

		expect(first.digest).toBe(same.digest);
		expect(first.digest).not.toBe(other.digest);
	});

	it("should digest the ignore patterns too", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();

		const withIgnore = universeFor(fileSystem, {
			ignore: ["index.ts"],
			include: ["src/**/*.ts"],
		});
		const without = universeFor(fileSystem, { include: ["src/**/*.ts"] });

		expect(withIgnore.digest).not.toBe(without.digest);
	});

	it("should give absent and empty ignore lists the same digest", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();
		const withoutIgnore = universeFor(fileSystem, { include: ["src/**/*.ts"] });
		const withEmptyIgnore = universeFor(fileSystem, {
			ignore: [],
			include: ["src/**/*.ts"],
		});

		expect(withoutIgnore.digest).toBe(withEmptyIgnore.digest);
	});

	it("should digest the rootDir the globs are anchored to", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();

		const here = universeFor(fileSystem, { include: ["src/**/*.ts"], rootDir: PACKAGE_ROOT });
		const elsewhere = universeFor(fileSystem, {
			include: ["src/**/*.ts"],
			rootDir: `${PACKAGE_ROOT}-two`,
		});

		expect(here.digest).not.toBe(elsewhere.digest);
	});

	it("should select a declared file by its declared origin, not by the map beside it", ({
		expect,
	}) => {
		expect.assertions(3);

		const { fileSystem, volume } = createMemoryFileSystem();
		const native = writeCompiled(volume, {
			luauRelative: "out/native/switch.luau",
			sources: [under("src/ui/switch.ts")],
		});
		const generated = writeCompiled(volume, {
			luauRelative: "out/math.luau",
			sources: [under("src/ui/math.ts")],
		});
		const undeclared = writeCompiled(volume, {
			luauRelative: "out/other.luau",
			sources: [under("src/ui/other.ts")],
		});
		const declared = new Map<string, FileOrigin>([
			[
				generated,
				{
					kind: "generated",
					sourceHash: "1",
					sourceMapHash: "2",
					sourceMapPath: `${generated}.map`,
					sourcePath: under("src/ecs/math.ts"),
				},
			],
			[native, { kind: "native" }],
		]);
		const origins = {
			declaredSourceOf: () => {},
			originOf: (luauPath) => declared.get(luauPath),
			relativePath: (luauPath) => luauPath,
		} satisfies FileOriginResolver;
		const universe = createInstrumentUniverse(
			{ include: ["out/native/**", "src/ecs/**/*.ts"], origins },
			fileSystem,
		);

		expect(universe!.includes(native)).toBeTrue();
		expect(universe!.includes(generated)).toBeTrue();
		expect(universe!.includes(undeclared)).toBeFalse();
	});
});
