import path from "node:path";
import { describe, it } from "vitest";

import { loadFixtures } from "#src/integration.ts";

const SAMPLE = path.join(import.meta.dirname, "../fixtures/sample");

describe(loadFixtures, () => {
	it("should serve each fixture file from memory at its real path", ({ expect }) => {
		expect.assertions(2);

		const { fileSystem } = loadFixtures(SAMPLE);

		expect(fileSystem.readFileSync(path.join(SAMPLE, "a.txt"), "utf8")).toBe("alpha\n");
		expect(fileSystem.readFileSync(path.join(SAMPLE, "nested/b.json"), "utf8")).toBe(
			'{ "beta": true }\n',
		);
	});

	it("should give each load its own volume", ({ expect }) => {
		expect.assertions(1);

		loadFixtures(SAMPLE).fileSystem.writeFileSync(path.join(SAMPLE, "a.txt"), "changed");

		expect(
			loadFixtures(SAMPLE).fileSystem.readFileSync(path.join(SAMPLE, "a.txt"), "utf8"),
		).toBe("alpha\n");
	});
});
