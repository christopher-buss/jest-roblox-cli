import type { Node } from "@oxc-project/types";

type ConstructRole = "erased" | "nested" | "statement" | "wrapper";

const COUNTED_STATEMENTS: ReadonlySet<string> = new Set([
	"BreakStatement",
	"ContinueStatement",
	"DebuggerStatement",
	"DoWhileStatement",
	"ExpressionStatement",
	"ForInStatement",
	"ForOfStatement",
	"ForStatement",
	"IfStatement",
	"LabeledStatement",
	"ReturnStatement",
	"SwitchStatement",
	"ThrowStatement",
	"TryStatement",
	"TSEnumDeclaration",
	"TSExportAssignment",
	"WhileStatement",
]);

const FUNCTION_TYPES: ReadonlySet<string> = new Set([
	"ArrowFunctionExpression",
	"FunctionDeclaration",
	"FunctionExpression",
]);

const DEFAULT_DECLARATIONS: ReadonlySet<string> = new Set([
	"ClassDeclaration",
	"FunctionDeclaration",
	"TSDeclareFunction",
	"TSInterfaceDeclaration",
]);

const WRAPPER_TYPES: ReadonlySet<string> = new Set([
	"ExportDefaultDeclaration",
	"ExportNamedDeclaration",
	"TSModuleDeclaration",
	"VariableDeclaration",
]);

export function roleOf(node: Node): ConstructRole {
	if (isTypeOnly(node)) {
		return "erased";
	}

	if (COUNTED_STATEMENTS.has(node.type) || isDefaultExpression(node)) {
		return "statement";
	}

	return WRAPPER_TYPES.has(node.type) ? "wrapper" : "nested";
}

export function isFunctionType(node: Node): boolean {
	return FUNCTION_TYPES.has(node.type);
}

export function keyName({ key, computed }: { computed: boolean; key: Node }): string | undefined {
	if (computed) {
		return undefined;
	}

	if (key.type === "Identifier") {
		return key.name;
	}

	return key.type === "Literal" && typeof key.value === "string" ? key.value : undefined;
}

export function functionName(node: Node): string | undefined {
	return (node.type === "FunctionDeclaration" || node.type === "FunctionExpression") && node.id
		? node.id.name
		: undefined;
}

export function memberStart(member: Node & { decorators?: ReadonlyArray<Node> }): number {
	const last = member.decorators?.at(-1);
	return last === undefined ? member.start : last.end;
}

function isTypeOnly(node: Node): boolean {
	return (
		node.type.startsWith("TSInterface") ||
		node.type === "TSTypeAliasDeclaration" ||
		node.type === "TSDeclareFunction" ||
		(node.type === "TSEnumDeclaration" && (node.const || node.declare)) ||
		(node.type === "TSModuleDeclaration" && node.declare) ||
		(node.type === "VariableDeclaration" && node.declare === true) ||
		(node.type === "ClassDeclaration" && node.declare === true) ||
		node.type === "ImportDeclaration" ||
		node.type === "TSImportEqualsDeclaration" ||
		node.type === "ExportAllDeclaration" ||
		(node.type === "ExportNamedDeclaration" && node.declaration === null)
	);
}

function isDefaultExpression(node: Node): boolean {
	return (
		node.type === "ExportDefaultDeclaration" && !DEFAULT_DECLARATIONS.has(node.declaration.type)
	);
}
