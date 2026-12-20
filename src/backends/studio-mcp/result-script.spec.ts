import { describe, it } from "vitest";

import { executeTestScriptAsync } from "./result-script.ts";

const SUB_CALL = /string\.sub\(_G\.__jestRobloxResult, (\d+), (\d+)\)/;

function fakeStudio(
	outputs: ReadonlyArray<string>,
	{ quote = false, truncateFrom = Infinity }: { quote?: boolean; truncateFrom?: number } = {},
) {
	const encoded = JSON.stringify(outputs);
	const codes: Array<string> = [];
	function answer(value: string): string {
		return quote ? JSON.stringify(`|${value}`) : `|${value}`;
	}

	return {
		codes,
		execute: async (code: string) => {
			codes.push(code);
			const sub = SUB_CALL.exec(code);
			if (sub !== null) {
				const start = Number(sub[1]) - 1;
				const chunk = encoded.slice(start, Number(sub[2]));
				return answer(start >= truncateFrom ? chunk.slice(1) : chunk);
			}

			return code.includes("table.pack") ? answer(encoded.length.toString()) : "nil";
		},
	};
}

describe(executeTestScriptAsync, () => {
	it("should return the script's outputs", async ({ expect }) => {
		expect.assertions(1);

		const studio = fakeStudio(['{"entries":[]}', "[]"]);

		await expect(
			executeTestScriptAsync({ execute: studio.execute, script: "return 1" }),
		).resolves.toStrictEqual(['{"entries":[]}', "[]"]);
	});

	it("should run the script as a vararg function so it can read ...", async ({ expect }) => {
		expect.assertions(1);

		const studio = fakeStudio(["x"]);
		await executeTestScriptAsync({
			execute: studio.execute,
			script: "local a = ...\nreturn a",
		});

		expect(studio.codes[0]).toContain("(function(...)\nlocal a = ...\nreturn a\nend)()");
	});

	it("should read a result larger than one chunk completely", async ({ expect }) => {
		expect.assertions(2);

		const big = "é".repeat(80_000);
		const studio = fakeStudio([big, "[]"]);
		const outputs = await executeTestScriptAsync({ execute: studio.execute, script: "" });

		expect(outputs).toStrictEqual([big, "[]"]);
		expect(studio.codes.filter((code) => SUB_CALL.test(code))).toHaveLength(3);
	});

	it("should accept values the tool returns in JSON quotes", async ({ expect }) => {
		expect.assertions(1);

		const studio = fakeStudio(["a", "b"], { quote: true });

		await expect(
			executeTestScriptAsync({ execute: studio.execute, script: "" }),
		).resolves.toStrictEqual(["a", "b"]);
	});

	it("should clear the stored result after reading it", async ({ expect }) => {
		expect.assertions(1);

		const studio = fakeStudio(["a"]);
		await executeTestScriptAsync({ execute: studio.execute, script: "" });

		expect(studio.codes.at(-1)).toBe("_G.__jestRobloxResult = nil");
	});

	it.for(["nil", '"|12', '"12"'])(
		"should throw when the wrapper returns %j",
		async (text, { expect }) => {
			expect.assertions(1);

			await expect(
				executeTestScriptAsync({ execute: async () => text, script: "" }),
			).rejects.toThrow(`execute_luau returned an unexpected value: ${text}`);
		},
	);

	it.for(["-1", "0", "1.5", "x"])(
		"should throw when the length is %j, not a count",
		async (length, { expect }) => {
			expect.assertions(1);

			await expect(
				executeTestScriptAsync({ execute: async () => `|${length}`, script: "" }),
			).rejects.toThrow("The test script wrapper returned no result length");
		},
	);

	it("should cut a long unexpected value to 200 characters in the error", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			executeTestScriptAsync({ execute: async () => "y".repeat(300), script: "" }),
		).rejects.toThrow(/^execute_luau returned an unexpected value: y{200}$/);
	});

	it("should read an unquoted chunk that ends in a quote", async ({ expect }) => {
		expect.assertions(1);

		const outputs = ["x".repeat(39_997), "y"];
		const studio = fakeStudio(outputs, { quote: false });

		await expect(
			executeTestScriptAsync({ execute: studio.execute, script: "" }),
		).resolves.toStrictEqual(outputs);
	});

	it("should not ask for an empty chunk when the result fills its last chunk", async ({
		expect,
	}) => {
		expect.assertions(2);

		const outputs = ["x".repeat(39_996)];
		const studio = fakeStudio(outputs);

		await expect(
			executeTestScriptAsync({ execute: studio.execute, script: "" }),
		).resolves.toStrictEqual(outputs);
		expect(studio.codes.filter((code) => SUB_CALL.test(code))).toHaveLength(1);
	});

	it("should wrap the script so Studio stores its outputs as ASCII-only JSON", async ({
		expect,
	}) => {
		expect.assertions(1);

		const studio = fakeStudio(["a"]);
		await executeTestScriptAsync({ execute: studio.execute, script: "return 1" });

		expect(studio.codes[0]).toMatchSnapshot();
	});

	it("should throw when a chunk comes back short", async ({ expect }) => {
		expect.assertions(1);

		const studio = fakeStudio(["abc"], { truncateFrom: 0 });

		await expect(
			executeTestScriptAsync({ execute: studio.execute, script: "" }),
		).rejects.toThrow("Result chunk at 0 has 6 characters, expected 7");
	});

	it("should name the offset and size of a short chunk past the first", async ({ expect }) => {
		expect.assertions(1);

		const studio = fakeStudio(["x".repeat(79_996)], { truncateFrom: 40_000 });

		await expect(
			executeTestScriptAsync({ execute: studio.execute, script: "" }),
		).rejects.toThrow("Result chunk at 40000 has 39999 characters, expected 40000");
	});
});
