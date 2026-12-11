import { Buffer } from "node:buffer";

import { type ContractCase, seed } from "#test/helpers/contract/case.ts";

const ENCODED_BYTES = [
	{ bytes: "636166c3a920e282ac", encoding: "utf8", text: "café €" },
	{ bytes: "636166e9", encoding: "latin1", text: "café" },
	{ bytes: "6800e900", encoding: "utf16le", text: "hé" },
	{ bytes: "6869", encoding: "base64", text: "aGk=" },
	{ bytes: "cafe", encoding: "hex", text: "cafe" },
] as const;

export const CONTENT_CASES = [
	[
		"should append to a new file and then to its end",
		({ expect, fileSystem, join }) => {
			expect.assertions(1);

			fileSystem.appendFileSync(join("log.txt"), "1");
			fileSystem.appendFileSync(join("log.txt"), "2");

			expect(fileSystem.readFileSync(join("log.txt"), "utf8")).toBe("12");
		},
	],
	[
		"should follow absolute and relative symbolic links",
		(input) => {
			const { expect, fileSystem, join } = input;
			expect.assertions(4);

			seed(input);
			fileSystem.symlinkSync(join("full"), join("absolute"));
			fileSystem.symlinkSync("full/sub", join("relative"));
			fileSystem.symlinkSync(join("missing"), join("dangling"));

			expect(fileSystem.realpathSync(join("absolute/sub/x.txt"))).toBe(
				join("full/sub/x.txt"),
			);
			expect(fileSystem.readFileSync(join("relative/x.txt"), "utf8")).toBe("x");
			expect(fileSystem.lstatSync(join("absolute")).isSymbolicLink()).toBeTrue();
			expect(fileSystem.existsSync(join("dangling"))).toBeFalse();
		},
	],
	[
		"should keep a byte order mark and replace invalid UTF-8",
		({ expect, fileSystem, join }) => {
			expect.assertions(2);

			fileSystem.writeFileSync(join("bom.txt"), "\uFEFFhi");
			fileSystem.writeFileSync(join("bad.txt"), Buffer.from([0x68, 0xff]));

			expect(fileSystem.readFileSync(join("bom.txt"), "utf8")).toBe("\uFEFFhi");
			expect(fileSystem.readFileSync(join("bad.txt"), "utf8")).toBe("h\uFFFD");
		},
	],
	[
		"should list a tree recursively with each entry's parent",
		(input) => {
			const { expect, fileSystem, join, paths } = input;
			expect.assertions(2);

			seed(input);

			expect(fileSystem.readdirSync(join("full"), { recursive: true })).toIncludeSameMembers([
				"sub",
				paths.join("sub", "x.txt"),
			]);
			expect(
				fileSystem
					.readdirSync(join("full"), { withFileTypes: true })
					.map(({ name, parentPath }) => ({ name, parentPath })),
			).toStrictEqual([{ name: "sub", parentPath: join("full") }]);
		},
	],
	[
		"should look up names by the volume's case rule and keep the written case",
		({ caseSensitive, expect, fileSystem, join }) => {
			expect.assertions(2);

			fileSystem.writeFileSync(join("Case.txt"), "C");

			expect(fileSystem.existsSync(join("case.txt"))).toBe(!caseSensitive);
			expect(fileSystem.readdirSync(join())).toStrictEqual(["Case.txt"]);
		},
	],
	[
		"should replace an existing file on rename",
		(input) => {
			const { expect, fileSystem, join } = input;
			expect.assertions(2);

			seed(input);
			fileSystem.renameSync(join("a.txt"), join("b.txt"));

			expect(fileSystem.readFileSync(join("b.txt"), "utf8")).toBe("A");
			expect(fileSystem.existsSync(join("a.txt"))).toBeFalse();
		},
	],
	[
		"should round-trip text in each encoding",
		({ expect, fileSystem, join }) => {
			expect.assertions(ENCODED_BYTES.length);

			const results = ENCODED_BYTES.map(({ encoding, text }) => {
				fileSystem.writeFileSync(join(encoding), text, encoding);
				return {
					bytes: fileSystem.readFileSync(join(encoding)).toHex(),
					encoding,
					text: fileSystem.readFileSync(join(encoding), encoding),
				};
			});

			for (const [index, expected] of ENCODED_BYTES.entries()) {
				expect(results[index]).toStrictEqual(expected);
			}
		},
	],
	[
		"should treat a backslash and a drive colon as name characters on POSIX",
		({ expect, fileSystem, join }) => {
			expect.assertions(1);

			fileSystem.writeFileSync(join("C:\\dir\\file.txt"), "w");

			expect(fileSystem.readdirSync(join())).toStrictEqual(["C:\\dir\\file.txt"]);
		},
		{ posixOnly: true },
	],
] as const satisfies ReadonlyArray<ContractCase>;
