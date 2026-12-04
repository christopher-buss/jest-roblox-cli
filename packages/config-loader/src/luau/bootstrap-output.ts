import { type ArkErrors, scope, type } from "arktype";

import type { LuauLiteral } from "./eval-literals.ts";

export const VALUE_SENTINEL = "<<config-loader:luau-config-value>>";
export const ERROR_SENTINEL = "<<config-loader:luau-config-error>>";
export const FUNCTIONS_SENTINEL = "<<config-loader:luau-config-functions>>";

const keyPathSchema = type("(number | string)[]");

const bootstrapErrorSchema = type({ kind: "'evaluate'", message: "string" })
	.or({ kind: "'root'", type: "string" })
	.or({ kind: "'root-function'" })
	.or({ kind: "'list-function' | 'serialize'", path: keyPathSchema, type: "string" })
	.or({ kind: "'call'", message: "string", path: keyPathSchema });

const bootstrapValueSchema = scope({
	table: { "[string]": "value" },
	value: "boolean | number | string | table | value[]",
})
	.type("value")
	.as<LuauLiteral>();

const functionPathsSchema = keyPathSchema.array();

const callResultsSchema = type({ "value?": bootstrapValueSchema }).array();

export type LuauKeyPath = ReadonlyArray<number | string>;

export interface LuauEvaluation {
	readonly functions: ReadonlyArray<LuauKeyPath>;
	readonly value: LuauLiteral;
}

export interface BootstrapOutput {
	readonly configFile: string;
	readonly run: {
		readonly error: null | { readonly message: string };
		readonly stderr: string;
		readonly stdout: string;
	};
}

interface SentinelLocation {
	readonly configFile: string;
	readonly start: number;
	readonly stdout: string;
}

export function formatKeyPath(keys: LuauKeyPath): string {
	return keys
		.map((key, index) => {
			if (typeof key === "number") {
				return `[${String(key)}]`;
			}

			return index === 0 ? key : `.${key}`;
		})
		.join("");
}

export function readEvaluation(output: BootstrapOutput): LuauEvaluation {
	const value = readValue(valueLine(output), bootstrapValueSchema);
	return { functions: readFunctionPaths(output), value };
}

export function readCallResults(output: BootstrapOutput): Array<LuauLiteral> {
	return readValue(valueLine(output), callResultsSchema).map(({ value }) => value);
}

function sentinelLine(
	{ configFile, run }: BootstrapOutput,
	sentinel: string,
): SentinelLocation | undefined {
	const stdout = `\n${run.stdout}`;
	const at = stdout.lastIndexOf(`\n${sentinel}`);
	return at === -1 ? undefined : { configFile, start: at + 1 + sentinel.length, stdout };
}

function parseSentinelLine({ configFile, start, stdout }: SentinelLocation): JSONValue {
	const end = stdout.indexOf("\n", start);
	const line = end === -1 ? stdout.slice(start) : stdout.slice(start, end);
	try {
		return JSON.parse(line);
	} catch (err) {
		throw new Error(`Luau config ${configFile} gave lute output that is not JSON: ${line}`, {
			cause: err,
		});
	}
}

function serializeFailure(
	{ path, type: valueType }: { path: LuauKeyPath; type: string },
	configFile: string,
): Error {
	const location = path.length === 0 ? "at its root" : `at ${formatKeyPath(path)}`;
	return new Error(
		`Luau config ${configFile} holds ${valueType} ${location}, which cannot cross into JSON. Move that value to a TypeScript config.`,
	);
}

function bootstrapFailure(failure: typeof bootstrapErrorSchema.infer, configFile: string): Error {
	switch (failure.kind) {
		case "call": {
			return new Error(
				`Luau config ${configFile} failed in lute at ${formatKeyPath(failure.path)}: ${failure.message.trim()}`,
			);
		}
		case "evaluate": {
			return new Error(`Luau config ${configFile} failed in lute: ${failure.message.trim()}`);
		}
		case "list-function": {
			return new Error(
				`Luau config ${configFile} holds a function inside a list at ${formatKeyPath(failure.path)}. A function value can sit only at a record key.`,
			);
		}
		case "root": {
			return new Error(
				`Luau config ${configFile} must return a table, but it returned ${failure.type}`,
			);
		}
		case "root-function": {
			return new Error(
				`Luau config ${configFile} returns a function. Return a table, and put a function value at a key of it.`,
			);
		}
		case "serialize": {
			return serializeFailure(failure, configFile);
		}
	}
}

function readBootstrapError(location: SentinelLocation): Error {
	const failure = bootstrapErrorSchema(parseSentinelLine(location));
	if (failure instanceof type.errors) {
		return new Error(
			`Luau config ${location.configFile} gave a lute error that is not a bootstrap error: ${failure.summary}`,
		);
	}

	return bootstrapFailure(failure, location.configFile);
}

function valueLine(output: BootstrapOutput): SentinelLocation {
	const value = sentinelLine(output, VALUE_SENTINEL);
	const error = sentinelLine(output, ERROR_SENTINEL);
	// Stryker disable next-line EqualityOperator: two sentinel lines never start at one offset
	if (error !== undefined && (value === undefined || error.start > value.start)) {
		throw readBootstrapError(error);
	}

	if (value === undefined) {
		const { error: failure, stderr, stdout } = output.run;
		const printed = stderr.trim() || stdout.trim() || (failure?.message ?? "no output");
		throw new Error(`Luau config ${output.configFile} failed in lute: ${printed}`);
	}

	return value;
}

function readFunctionPaths(output: BootstrapOutput): Array<Array<number | string>> {
	const location = sentinelLine(output, FUNCTIONS_SENTINEL);
	if (location === undefined) {
		return [];
	}

	const paths = functionPathsSchema(parseSentinelLine(location));
	if (paths instanceof type.errors) {
		throw new Error(
			`Luau config ${output.configFile} gave lute output that is not a list of key paths: ${paths.summary}`,
		);
	}

	return paths;
}

function readValue<T>(location: SentinelLocation, schema: (data: JSONValue) => ArkErrors | T): T {
	const value = schema(parseSentinelLine(location));
	if (value instanceof type.errors) {
		throw new Error(
			`Luau config ${location.configFile} gave lute output that is not a Luau value: ${value.summary}`,
		);
	}

	return value;
}
