import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import * as path from "node:path";
import { describe, it } from "vitest";

import { ensureLuauConfigTypes, writeLuauConfigTypes } from "./type.ts";

const HOME = path.resolve("/home/user");
const TYPE_MODULE = path.join(HOME, ".jest-roblox", "typedefs", "1.2.3", "config.luau");

describe("type", () => {
	describe(writeLuauConfigTypes, () => {
		it("should write jest's Config type to its versioned home folder", ({ expect }) => {
			expect.assertions(2);

			const { fileSystem, volume } = createMemoryFileSystem();

			const directory = writeLuauConfigTypes({
				fileSystem,
				homeDirectory: HOME,
				version: "1.2.3",
			});

			expect(directory).toBe(path.dirname(TYPE_MODULE));
			expect(volume.readFileSync(TYPE_MODULE, "utf-8")).toContain("export type Config =");
		});
	});

	describe(ensureLuauConfigTypes, () => {
		it("should write jest's Config type when it is missing", ({ expect }) => {
			expect.assertions(2);

			const { fileSystem, volume } = createMemoryFileSystem();

			expect(
				ensureLuauConfigTypes({ fileSystem, homeDirectory: HOME, version: "1.2.3" }),
			).toBeUndefined();
			expect(volume.readFileSync(TYPE_MODULE, "utf-8")).toContain("export type Config =");
		});
	});
});
