import buffer from "node:buffer";
import { describe, it, type TestContext } from "vitest";

import { createBinaryPlace } from "#test/helpers/binary-place.ts";

interface PlaceFile {
	filePath: string;
	readFile: (filePath: string) => buffer.Buffer;
}

export function describePlaceFileContract(
	name: string,
	create: (context: TestContext, bytes: buffer.Buffer) => PlaceFile,
): void {
	describe(`place file reader: ${name}`, () => {
		it("should read a file as raw bytes", (context) => {
			const { expect } = context;
			expect.assertions(2);

			const bytes = createBinaryPlace();
			const { filePath, readFile } = create(context, bytes);

			const read = readFile(filePath);

			expect(read).toBeInstanceOf(buffer.Buffer);
			expect(read).toStrictEqual(bytes);
		});
	});
}
