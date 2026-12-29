import { describe, it, vi } from "vitest";

import { decodeLuauString } from "./string-literal.ts";

describe(decodeLuauString, () => {
	it("should strip either quote style", ({ expect }) => {
		expect.assertions(2);

		expect(decodeLuauString('"double"')).toBe("double");
		expect(decodeLuauString("'single'")).toBe("single");
	});

	it("should resolve character, byte, and codepoint escapes", ({ expect }) => {
		expect.assertions(3);

		expect(decodeLuauString(String.raw`"a\"b\\c\'d"`)).toBe(String.raw`a"b\c'd`);
		expect(decodeLuauString(String.raw`"\a\b\f\n\r\t\v"`)).toBe("\b\f\n\r\t\v");
		expect(decodeLuauString(String.raw`"\x41\65\u{1F600}"`)).toBe("AA😀");
	});

	it("should join byte escapes that spell one UTF-8 sequence", ({ expect }) => {
		expect.assertions(2);

		expect(decodeLuauString(String.raw`"\xE2\x88\x9E"`)).toBe("∞");
		expect(decodeLuauString(String.raw`"\226\136\158"`)).toBe("∞");
	});

	it.for([String.raw`"\u{FEFF}a"`, String.raw`"\xEF\xBB\xBFa"`, '"\uFEFF\\97"'])(
		"should keep a byte order mark at the start of %j",
		(text, { expect }) => {
			expect.assertions(1);

			expect(decodeLuauString(text)).toBe("\uFEFFa");
		},
	);

	it("should treat an escaped newline as a newline and \\z as a whitespace skip", ({
		expect,
	}) => {
		expect.assertions(3);

		expect(decodeLuauString('"a\\\nb"')).toBe("a\nb");
		expect(decodeLuauString('"a\\\r\nb"')).toBe("a\nb");
		expect(decodeLuauString('"a\\z  \n  b"')).toBe("ab");
	});

	it.for([
		['"a\\\rb"', "a\nb"],
		['"a\\\r\\\nb"', "a\n\nb"],
		['"a\\z \t\r\n\f\v\u00A0b"', "a\u00A0b"],
		['"a\\\u2028b"', "a\u2028b"],
		["[[\ra]]", "\ra"],
		["[[\n\ra]]", "\ra"],
		["[[\r\r\na]]", "\r\na"],
		["[[a\r\nb\rc\n\rd\r\r\ne]]", "a\nb\rc\n\rd\r\ne"],
	] satisfies Array<[string, string]>)(
		"should read the line ends of %j as Luau does",
		([text, value], { expect }) => {
			expect.assertions(1);

			expect(decodeLuauString(text)).toBe(value);
		},
	);

	it("should drop only the first newline of a long bracket", ({ expect }) => {
		expect.assertions(3);

		expect(decodeLuauString("[[plain]]")).toBe("plain");
		expect(decodeLuauString("[==[\r\nkeep\n]==]")).toBe("keep\n");
		expect(decodeLuauString("[=[a]]b]=]")).toBe("a]]b");
	});

	it("should return an unescaped literal without a UTF-8 encode pass", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const encode = vi.spyOn(TextEncoder.prototype, "encode");
		onTestFinished(() => {
			encode.mockRestore();
		});
		const result = decodeLuauString('"simple"');
		const calls = encode.mock.calls.length;

		expect(result).toBe("simple");
		expect(calls).toBe(0);
	});
});
