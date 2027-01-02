import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import { Buffer } from "node:buffer";
import { describe, it } from "vitest";

import { hashBuffer, hashFile, hashString } from "./hash.ts";

describe("hash", () => {
	describe(hashBuffer, () => {
		it("should return consistent SHA256 hash for same input", ({ expect }) => {
			expect.assertions(2);

			const data = Buffer.from("test data");
			const hash1 = hashBuffer(data);
			const hash2 = hashBuffer(data);

			expect(hash1).toBe(hash2);
			expect(hash1).toHaveLength(64);
		});

		it("should return different hash for different input", ({ expect }) => {
			expect.assertions(1);

			const hash1 = hashBuffer(Buffer.from("data1"));
			const hash2 = hashBuffer(Buffer.from("data2"));

			expect(hash1).not.toBe(hash2);
		});

		it("should return hex string", ({ expect }) => {
			expect.assertions(1);

			const hash = hashBuffer(Buffer.from("test"));

			expect(hash).toMatch(/^[0-9a-f]{64}$/);
		});
	});

	describe(hashString, () => {
		it("should hash the text's UTF-8 bytes identically to hashBuffer", ({ expect }) => {
			expect.assertions(1);

			expect(hashString("-- é")).toBe(hashBuffer(Buffer.from("-- é", "utf8")));
		});
	});

	describe(hashFile, () => {
		it("should hash the file's bytes identically to hashBuffer", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem({ "/dir/file.luau": "local x = 1" });

			expect(hashFile("/dir/file.luau", fileSystem)).toBe(
				hashBuffer(Buffer.from("local x = 1")),
			);
		});
	});
});
