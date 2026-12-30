import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import * as path from "node:path";
import { describe, it } from "vitest";

import type { TypesFileSystem } from "../ports.ts";
import { ensureLuauConfigTypes, writeLuauConfigTypes } from "./typedefs.ts";

const HOME = path.resolve("/home/user");
const TYPE_MODULE = path.join(HOME, ".widget", "typedefs", "1.2.3", "config.luau");
const SOURCE = "export type Config = {}";

function locationOf(fileSystem: TypesFileSystem) {
	return {
		fileSystem,
		homeDirectory: HOME,
		source: SOURCE,
		toolFolder: ".widget",
		version: "1.2.3",
	};
}

describe("typedefs", () => {
	describe(writeLuauConfigTypes, () => {
		it("should replace the type module in the versioned home folder", ({ expect }) => {
			expect.assertions(2);

			const { fileSystem, volume } = createMemoryFileSystem({ [TYPE_MODULE]: "-- old" });

			const directory = writeLuauConfigTypes(locationOf(fileSystem));

			expect(directory).toBe(path.dirname(TYPE_MODULE));
			expect(volume.readFileSync(TYPE_MODULE, "utf-8")).toBe(SOURCE);
		});

		it("should move a whole file into place so a parallel run never reads part of it", ({
			expect,
		}) => {
			expect.assertions(2);

			const { fileSystem, volume } = createMemoryFileSystem();
			const moved: Array<string> = [];
			const recording = {
				...fileSystem,
				renameSync: (from, to) => {
					moved.push(fileSystem.readFileSync(from, "utf-8"));
					fileSystem.renameSync(from, to);
				},
			} satisfies TypesFileSystem;

			writeLuauConfigTypes(locationOf(recording));

			expect(moved).toStrictEqual([SOURCE]);
			expect(volume.readdirSync(path.dirname(TYPE_MODULE))).toStrictEqual(["config.luau"]);
		});
	});

	describe(ensureLuauConfigTypes, () => {
		it("should write the type module when it is missing", ({ expect }) => {
			expect.assertions(2);

			const { fileSystem, volume } = createMemoryFileSystem();

			expect(ensureLuauConfigTypes(locationOf(fileSystem))).toBeUndefined();
			expect(volume.readFileSync(TYPE_MODULE, "utf-8")).toBe(SOURCE);
		});

		it("should keep a type module that is already there", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem, volume } = createMemoryFileSystem({ [TYPE_MODULE]: "-- kept" });

			ensureLuauConfigTypes(locationOf(fileSystem));

			expect(volume.readFileSync(TYPE_MODULE, "utf-8")).toBe("-- kept");
		});

		it("should return the failure when the home folder cannot be written", ({ expect }) => {
			expect.assertions(2);

			const denied = new Error("EACCES: permission denied");
			const { fileSystem } = createMemoryFileSystem();
			const readOnly = {
				...fileSystem,
				mkdirSync: () => {
					throw denied;
				},
			} satisfies TypesFileSystem;

			const failure = ensureLuauConfigTypes(locationOf(readOnly));

			expect(failure).toHaveProperty(
				"message",
				`Could not write the Luau config types to ${path.dirname(TYPE_MODULE)}: EACCES: permission denied`,
			);
			expect(failure).toHaveProperty("cause", denied);
		});

		it("should name a failure that is not an Error", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const failing = {
				...fileSystem,
				mkdirSync: () => {
					// oxlint-disable-next-line typescript/only-throw-error -- a non-Error throw is the case under test
					throw "disk full";
				},
			} satisfies TypesFileSystem;

			expect(ensureLuauConfigTypes(locationOf(failing))).toHaveProperty(
				"message",
				`Could not write the Luau config types to ${path.dirname(TYPE_MODULE)}: disk full`,
			);
		});
	});
});
