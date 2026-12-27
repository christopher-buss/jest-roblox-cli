import type { LuteBinary } from "@isentinel/luau-ast/lute";
import { loadLuauParser, type LuauParser } from "@isentinel/luau-ast/parser";

import type { ConfigValue } from "../config-value.ts";
import { emptyTablesToLists, type PathSchema } from "../empty-tables.ts";
import type { LutePorts } from "../ports.ts";
import type { LuauEvaluation, LuauKeyPath } from "./bootstrap-output.ts";
import { evalLuauReturnLiterals } from "./eval-literals.ts";
import { placeLuauFunctions } from "./functions.ts";
import { evaluateWithLuteAsync } from "./lute.ts";

export interface LuauConfigRead {
	readonly binary: LuteBinary;
	readonly configFile: string;
	readonly schema: PathSchema;
}

export interface LuauExport {
	readonly exported: ConfigValue;
	readonly functions: ReadonlyArray<LuauKeyPath>;
}

let parser: LuauParser | undefined;

export async function readLuauConfigAsync(
	{ binary, configFile, schema }: LuauConfigRead,
	ports: LutePorts,
): Promise<LuauExport> {
	const { functions, value } = await evaluateAsync({ binary, configFile }, ports);
	if (typeof value !== "object") {
		throw new Error(`Luau config ${configFile} must return a table`);
	}

	const exported = Array.isArray(value)
		? value.map((element) => emptyTablesToLists(element, schema))
		: emptyTablesToLists(value, schema);
	return { exported: placeLuauFunctions(exported, functions), functions };
}

async function evaluateAsync(
	{ binary, configFile }: Pick<LuauConfigRead, "binary" | "configFile">,
	ports: LutePorts,
): Promise<LuauEvaluation> {
	parser ??= loadLuauParser();
	const parsed = parser.parse(ports.fileSystem.readFileSync(configFile, "utf-8"));
	if (!parsed.ok) {
		throw new Error(`Failed to parse Luau config ${configFile}: ${parsed.errors.join("; ")}`);
	}

	const evaluation = evalLuauReturnLiterals(parsed.root);
	if (evaluation.kind === "value") {
		return { functions: [], value: evaluation.value };
	}

	return evaluateWithLuteAsync({ binary, configFile, unreadable: evaluation }, ports);
}
