import { type } from "arktype";

const RESULT_GLOBAL = "__jestRobloxResult";
const RETURN_MARK = "|";

const RESULT_CHUNK_SIZE = 40_000;

const outputsSchema = type("string[]");
const quotedReturnSchema = type("string.json.parse").to("string");

type ExecuteLuau = (code: string) => Promise<string>;

export async function executeTestScriptAsync({
	execute,
	script,
}: {
	readonly execute: ExecuteLuau;
	readonly script: string;
}): Promise<Array<string>> {
	const length = Number(decodeReturn(await execute(wrapTestScript(script))));
	if (!Number.isSafeInteger(length) || length <= 0) {
		throw new Error("The test script wrapper returned no result length");
	}

	const chunks: Array<string> = [];
	for (let start = 0; start < length; start += RESULT_CHUNK_SIZE) {
		const end = Math.min(start + RESULT_CHUNK_SIZE, length);
		const chunk = decodeReturn(
			await execute(
				`return "${RETURN_MARK}" .. string.sub(_G.${RESULT_GLOBAL}, ${String(start + 1)}, ${String(end)})`,
			),
		);
		if (chunk.length !== end - start) {
			throw new Error(
				`Result chunk at ${String(start)} has ${String(chunk.length)} characters, expected ${String(end - start)}`,
			);
		}

		chunks.push(chunk);
	}

	await execute(`_G.${RESULT_GLOBAL} = nil`);
	return outputsSchema.assert(JSON.parse(chunks.join("")));
}

function wrapTestScript(script: string): string {
	return [
		"local __jestRobloxOutputs = table.pack((function(...)",
		script,
		"end)())",
		'local __jestRobloxEncoded = game:GetService("HttpService"):JSONEncode({ table.unpack(__jestRobloxOutputs, 1, __jestRobloxOutputs.n) })',
		'__jestRobloxEncoded = string.gsub(__jestRobloxEncoded, "[\\194-\\244][\\128-\\191]*", function(sequence)',
		"\tlocal ok, codepoint = pcall(utf8.codepoint, sequence)",
		"\tif not ok then",
		'\t\treturn "\\\\ufffd"',
		"\tend",
		"\tif codepoint < 0x10000 then",
		'\t\treturn string.format("\\\\u%04x", codepoint)',
		"\tend",
		"\tlocal offset = codepoint - 0x10000",
		'\treturn string.format("\\\\u%04x\\\\u%04x", 0xD800 + offset // 0x400, 0xDC00 + offset % 0x400)',
		"end)",
		'__jestRobloxEncoded = string.gsub(__jestRobloxEncoded, "[\\128-\\255]", "\\\\ufffd")',
		`_G.${RESULT_GLOBAL} = __jestRobloxEncoded`,
		`return "${RETURN_MARK}" .. tostring(#__jestRobloxEncoded)`,
	].join("\n");
}

function decodeReturn(text: string): string {
	const value = text.startsWith('"') ? quotedReturnSchema(text) : text;
	if (value instanceof type.errors || !value.startsWith(RETURN_MARK)) {
		throw new Error(`execute_luau returned an unexpected value: ${text.slice(0, 200)}`);
	}

	return value.slice(RETURN_MARK.length);
}
