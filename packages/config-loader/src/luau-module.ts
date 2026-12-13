import {
	type MoonwaveField,
	renderDefineConfigBlock,
	renderMoonwaveBlock,
	renderMoonwaveType,
} from "./moonwave.ts";
import { elementsOf, isRecord, list, present, propertiesOf } from "./schema-json.ts";

/** A schema node, read through its serialized form. */
export interface SchemaNode {
	/** The node's serialized form. */
	readonly json: JSONValue;
}

/** A schema to write Luau config types from, such as an arktype `Type`. */
export interface TypeSchema {
	/** The schema node. */
	readonly internal: SchemaNode;
}

/** The Moonwave class that holds the docs of a tool's Luau type module. */
export interface LuauDocumentationClass {
	/** The class name, such as `JestRobloxConfig`. */
	readonly name: string;
	/** One line on what the module types. */
	readonly description: string;
}

/** How {@link renderLuauConfigTypes} writes a tool's Luau type module. */
export interface LuauTypesOptions {
	/**
	 * The comment lines above a line of the module and above its line in the
	 * Moonwave docs, keyed by a type name or a `Type.key` path
	 * (`Config.test.root` for a key of an unnamed table). A key that matches
	 * no line throws.
	 */
	readonly comments?: ReadonlyMap<string, ReadonlyArray<string>>;
	/** The Moonwave class the module's docs sit within. */
	readonly docClass: LuauDocumentationClass;
	/**
	 * The doc text of each named type, `Config` and each key of a record
	 * type. A member with no doc text throws.
	 */
	readonly docs: Pick<ReadonlyMap<string, string>, "get">;
	/** The command that regenerates the module, named in its header. */
	readonly generator: string;
	/** Whether `defineConfig` also takes a list of configs. */
	readonly list?: boolean;
	/**
	 * Types written by name before `Config`, in this order. Wherever the
	 * schema holds one of them, the module refers to it by name.
	 */
	readonly types?: ReadonlyArray<readonly [name: string, schema: TypeSchema]>;
}

interface Context {
	readonly comments: ReadonlyMap<string, ReadonlyArray<string>>;
	readonly docClass: string;
	readonly docs: Pick<ReadonlyMap<string, string>, "get">;
	readonly named: ReadonlyMap<string, string>;
	readonly used: Set<string>;
}

interface At {
	readonly context: Context;
	readonly fields: Array<MoonwaveField>;
	readonly indent: string;
	readonly path: string;
	readonly top?: boolean;
}

const ROOT = "Config";

const EXTENDS_KEY = "extends";

const EXTENDS = {
	key: EXTENDS_KEY,
	value: ["string", { proto: "Array", sequence: "string" }],
};

const IDENTIFIER = /^[A-Z_a-z]\w*$/;

const QUOTED = /^".*"$/s;

const RESERVED = new Set(
	"and break do else elseif end false for function if in local nil not or repeat return then true until while".split(
		" ",
	),
);

const DOMAINS = new Map([
	["Array", "{ unknown }"],
	["boolean", "boolean"],
	["number", "number"],
	["object", "{ [string]: unknown }"],
	["string", "string"],
]);

const KEY_ORDER = new Intl.Collator("en");

/**
 * Writes the Luau type module for a tool's config schema: an exported type for
 * each named type and for `Config`, and a pass-through `defineConfig`. A value
 * a Luau config cannot hold, such as a function, is left out. A refinement,
 * such as a pattern or a range, widens to its base type. A list key also takes
 * a function of the merged list below it.
 *
 * @param schema - The schema of one config file's settings.
 * @param options - The module's names, comments, docs and header.
 * @returns The module source.
 */
export function renderLuauConfigTypes(schema: TypeSchema, options: LuauTypesOptions): string {
	const types = options.types ?? [];
	const context = {
		comments: options.comments ?? new Map(),
		docClass: options.docClass.name,
		docs: options.docs,
		named: new Map(types.map(([name, type]) => [key(type.internal.json), name])),
		used: new Set<string>(),
	} satisfies Context;
	const aliases = [
		...types.map(([name, type]) => renderAlias(type.internal.json, { name, context })),
		renderAlias(withExtends(schema.internal.json), { name: ROOT, context }),
	];
	refuseUnusedComments(context);

	return [
		"--!strict",
		`-- Generated from the config schema by ${options.generator}. Do not edit.`,
		...renderMoonwaveBlock([`@class ${options.docClass.name}`], options.docClass.description),
		"",
		aliases.join("\n\n"),
		"",
		...renderDefineConfig(options.list === true, context.docClass),
	].join("\n");
}

function refuseUnusedComments({ comments, used }: Context): void {
	const unusedPaths = comments
		.keys()
		.filter((path) => !used.has(path))
		.toArray();
	if (unusedPaths.length > 0) {
		throw new Error(
			`No line of the Luau config types matches the comment at ${unusedPaths.join(", ")}`,
		);
	}
}

function renderDefineConfig(takesList: boolean, within: string): Array<string> {
	const accepted = takesList ? `${ROOT} | { ${ROOT} }` : ROOT;
	return [
		...renderDefineConfigBlock({ accepted, takesList, within }),
		`local function defineConfig(config: ${accepted}): ${accepted}`,
		"\treturn config",
		"end",
		"",
		"return {",
		"\tdefineConfig = defineConfig,",
		"}",
		"",
	];
}

function key(node: JSONValue): string {
	return JSON.stringify(node);
}

function withExtends(node: JSONValue): JSONValue {
	if (!isRecord(node) || propertiesOf(node).some((property) => property.key === EXTENDS_KEY)) {
		return node;
	}

	return { ...node, optional: [...list(node["optional"]), EXTENDS] };
}

function commentFor(context: Context, path: string): Array<string> {
	const lines = context.comments.get(path);
	if (lines === undefined) {
		return [];
	}

	context.used.add(path);
	return lines.map((line) => `-- ${line}`);
}

function documentationFor(context: Context, path: string): string {
	const text = context.docs.get(path);
	if (text === undefined) {
		throw new Error(`The Luau config member ${path} has no doc text`);
	}

	return text;
}

function renderAlias(
	node: JSONValue,
	{ name, context }: { context: Context; name: string },
): string {
	const fields: Array<MoonwaveField> = [];
	const at = { context, fields, indent: "", path: name, top: true } satisfies At;
	const type = renderNode(node, at);
	if (type === undefined) {
		throw new Error(`The config type ${name} holds no value a Luau config can hold`);
	}

	return [
		...renderMoonwaveType({
			name,
			comments: commentFor(context, name),
			describe: (path) => documentationFor(context, path),
			fields,
			type,
			within: context.docClass,
		}),
		...commentFor(context, name),
		`export type ${name} = ${type}`,
	].join("\n");
}

function renderUnit(unit: JSONValue | undefined): string | undefined {
	if (unit === "undefined") {
		return undefined;
	}

	if (typeof unit === "string") {
		return QUOTED.test(unit) ? unit : JSON.stringify(unit);
	}

	if (typeof unit === "boolean") {
		return String(unit);
	}

	return typeof unit === "number" ? "number" : undefined;
}

function renderRecord(node: JSONObject, at: At): string | undefined {
	if ("morphs" in node) {
		return renderUnion(list(node["morphs"]).slice(0, 1), at);
	}

	if ("unit" in node) {
		return renderUnit(node["unit"]);
	}

	if ("sequence" in node) {
		return renderList(elementsOf(node["sequence"]), at);
	}

	const { domain, proto } = node;
	if (typeof domain === "string" && domain !== "object") {
		return DOMAINS.get(domain);
	}

	if (typeof proto === "string") {
		return DOMAINS.get(proto);
	}

	return renderTable(node, at);
}

function renderNode(node: JSONValue, at: At): string | undefined {
	const name = at.top === true ? undefined : at.context.named.get(key(node));
	if (name !== undefined) {
		return name;
	}

	if (Array.isArray(node)) {
		return renderUnion(node, at);
	}

	return isRecord(node) ? renderRecord(node, at) : DOMAINS.get(String(node));
}

function isList(node: JSONValue, context: Context): node is JSONObject {
	return isRecord(node) && "sequence" in node && !context.named.has(key(node));
}

function asBoolean(type: string, types: ReadonlyArray<string>): string {
	if (type === "true" && types.includes("false")) {
		return "boolean";
	}

	return type === "false" && types.includes("true") ? "boolean" : type;
}

function renderUnion(branches: ReadonlyArray<JSONValue>, at: At): string | undefined {
	const inner = { ...at, top: false };
	const lists = branches.filter((branch) => isList(branch, at.context));
	const elements = lists.flatMap((branch) => elementsOf(branch["sequence"]));
	const merged = elements.length === 0 ? undefined : renderList(elements, inner);
	const rendered = branches.flatMap((branch) => {
		if (!isList(branch, at.context)) {
			const type = renderNode(branch, inner);
			return type === undefined ? [] : [type];
		}

		return merged === undefined ? [] : [merged];
	});
	const unique = [...new Set(rendered.map((type) => asBoolean(type, rendered)))];
	return unique.length === 0 ? undefined : unique.join(" | ");
}

function renderList(elements: ReadonlyArray<JSONValue>, at: At): string | undefined {
	const element = renderUnion(elements, at);
	return element === undefined ? undefined : `{ ${element} }`;
}

function renderKey(name: string): string {
	return IDENTIFIER.test(name) && !RESERVED.has(name) ? name : `[${JSON.stringify(name)}]`;
}

function isUnion(type: string): boolean {
	let depth = 0;
	// Stryker disable next-line EqualityOperator: past the end the character is undefined and " | " cannot start, so <= finds nothing more
	for (let index = 0; index < type.length; index += 1) {
		const character = type[index];
		if (character === "{" || character === "(") {
			depth += 1;
		} else if (character === "}" || character === ")") {
			depth -= 1;
		} else if (depth === 0 && type.startsWith(" | ", index)) {
			return true;
		}
	}

	return false;
}

function isListType(type: string): boolean {
	return type.startsWith("{ ") && !isUnion(type);
}

function withMerger(type: string): string {
	return isListType(type) ? `${type} | ((below: ${type}) -> ${type})` : type;
}

function optionalOf(type: string): string {
	return isUnion(type) ? `(${type})?` : `${type}?`;
}

function renderProperties(node: JSONObject, at: At): Array<string> | undefined {
	const inner = `${at.indent}\t`;
	const properties = propertiesOf(node).toSorted((a, b) => KEY_ORDER.compare(a.key, b.key));
	const lines: Array<string> = [];
	for (const property of properties) {
		const path = `${at.path}.${property.key}`;
		const type = renderNode(property.value, { ...at, indent: inner, path, top: false });
		if (type === undefined && !property.optional) {
			return undefined;
		}

		if (type === undefined) {
			continue;
		}

		const value = property.optional ? optionalOf(withMerger(type)) : withMerger(type);
		const comments = commentFor(at.context, path);
		if (at.top === true) {
			at.fields.push({ key: property.key, comments, path, type: value });
		}

		lines.push(
			...comments.map((comment) => `${inner}${comment}`),
			`${inner}${renderKey(property.key)}: ${value},`,
		);
	}

	return lines;
}

function renderIndex(node: JSONObject, at: At): Array<string> {
	const inner = `${at.indent}\t`;
	const signatures = list(node["index"]);
	if (signatures.length === 0) {
		return [`${inner}[string]: ${node["undeclared"] === "reject" ? "never" : "unknown"},`];
	}

	return signatures.filter(isRecord).flatMap((entry) => {
		const signature = renderUnion(present(entry["signature"]), at);
		const value = renderUnion(present(entry["value"]), { ...at, indent: inner });
		return signature === undefined || value === undefined
			? [`${inner}[string]: never,`]
			: [`${inner}[${signature}]: ${value},`];
	});
}

function renderTable(node: JSONObject, at: At): string | undefined {
	const properties = renderProperties(node, at);
	if (properties === undefined) {
		return undefined;
	}

	return `{\n${[...properties, ...renderIndex(node, at)].join("\n")}\n${at.indent}}`;
}
