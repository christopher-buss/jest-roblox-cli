import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import buffer from "node:buffer";
import path from "node:path";
import { describe, it, vi } from "vitest";

import { describePlaceFileContract } from "#test/helpers/contract/place-file.ts";
import { createPlacePayload } from "./file-system.ts";

describePlaceFileContract("memfs", (_context, bytes) => {
	const { fileSystem } = createMemoryFileSystem();
	const filePath = path.resolve("test.rbxl");
	fileSystem.mkdirSync(path.dirname(filePath), { recursive: true });
	fileSystem.writeFileSync(filePath, bytes);
	return { filePath, readFile: fileSystem.readFileSync };
});

describe("place file adapter", () => {
	it.for([
		{ name: "game.RBXLX", format: "rbxlx" },
		{ name: "game.rbxl", format: "rbxl" },
		{ name: "game.other", format: "rbxl" },
	] satisfies Array<{ format: "rbxl" | "rbxlx"; name: string }>)(
		"should resolve the path and copy binary bytes using $format",
		({ name, format }, { expect }) => {
			expect.assertions(3);

			const data = buffer.Buffer.from([1, 2, 255]);
			const readFile = vi.fn<(filePath: string) => buffer.Buffer>(() => data);
			const payload = createPlacePayload({ placeFilePath: name, readFile });

			expect(payload).toStrictEqual({
				body: new Uint8Array([1, 2, 255]),
				filePath: path.resolve(name),
				format,
			});
			expect(readFile).toHaveBeenCalledExactlyOnceWith(path.resolve(name));

			data[0] = 9;

			expect(payload.body[0]).toBe(1);
		},
	);
});
