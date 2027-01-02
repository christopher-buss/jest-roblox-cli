import { describe, it } from "vitest";

import { createPrintWriter } from "./print-writer.ts";

describe(createPrintWriter, () => {
	it("should put a space between two texts that join", ({ expect }) => {
		expect.assertions(1);

		const writer = createPrintWriter();
		for (const text of ["local", "", "a", "=", "1"]) {
			writer.write(text);
		}

		expect(writer.code()).toBe("local a=1");
	});

	it("should put no space after the space that a caller writes", ({ expect }) => {
		expect.assertions(1);

		const writer = createPrintWriter();
		writer.write("local");
		writer.space("\t");
		writer.write("a");
		writer.space("");
		writer.write("b");

		expect(writer.code()).toBe("local\ta b");
	});

	it("should separate the next text from a text that it follows", ({ expect }) => {
		expect.assertions(2);

		const writer = createPrintWriter();
		writer.follow("local");
		writer.separate("");

		expect(writer.code()).toBe("");

		writer.separate("a");
		writer.separate("a");

		expect(writer.code()).toBe(" ");
	});

	it("should give the line and the column after the last text", ({ expect }) => {
		expect.assertions(2);

		const writer = createPrintWriter();
		writer.write("ab");

		expect(writer.position()).toStrictEqual({ column: 2, line: 1 });

		writer.write("\n\nend");

		expect(writer.position()).toStrictEqual({ column: 3, line: 3 });
	});
});
