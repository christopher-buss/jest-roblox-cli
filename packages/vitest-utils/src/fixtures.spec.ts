import { memfs } from "memfs";
import { Buffer } from "node:buffer";
import path from "node:path";
import { describe, it } from "vitest";

import { bindFixtureLoader } from "./fixtures.ts";

describe(bindFixtureLoader, () => {
	it("should copy a nested fixture tree byte for byte and keep empty folders", ({ expect }) => {
		expect.assertions(2);

		const directory = "/project/fixtures";
		const data = path.join(directory, "data.bin");
		const empty = path.join(directory, "empty");
		const marker = path.join(empty, ".keep");
		const { vol } = memfs({ [data]: "", [marker]: "" });
		vol.writeFileSync(data, Buffer.from([0, 255, 128]));
		vol.unlinkSync(marker);

		const { fileSystem } = bindFixtureLoader(vol)(directory);

		expect(fileSystem.readFileSync(data)).toStrictEqual(Buffer.from([0, 255, 128]));
		expect(fileSystem.readdirSync(empty)).toBeEmpty();
	});

	it("should reject an entry that is not a file or a folder", ({ expect }) => {
		expect.assertions(1);

		const { vol } = memfs({ "/fixtures/real.txt": "x" });
		vol.symlinkSync("/fixtures/real.txt", "/fixtures/link");

		expect(() => bindFixtureLoader(vol)("/fixtures")).toThrow(
			`Fixture ${path.join("/fixtures", "link")} is not a file or a directory`,
		);
	});
});
