import type {
	CallExpression,
	Expression,
	IdentifierReference,
	StaticMemberExpression,
	StringLiteral,
	TemplateLiteral,
} from "@oxc-project/types";

import { parseSync, Visitor } from "oxc-parser";

import { buildAncestorChain, readMode } from "../ancestor-chain.ts";
import type {
	RawTestDefinition,
	TestCallee,
	TestDefinition,
	TestMode,
} from "../typecheck-types.ts";

const TEST_FUNCTIONS = new Set(["it", "test"]);
const SUITE_FUNCTIONS = new Set(["describe", "suite"]);
const ALL_FUNCTIONS = new Set([...SUITE_FUNCTIONS, ...TEST_FUNCTIONS]);
const FACTORY_MODIFIERS = new Set([
	"each",
	"extend",
	"for",
	"override",
	"runIf",
	"scoped",
	"skipIf",
]);

export function collectTestDefinitions(source: string): Array<TestDefinition> {
	const result = parseSync("test.ts", source);
	const raw: Array<RawTestDefinition> = [];

	const visitor = new Visitor({
		CallExpression(node) {
			const definition = extractDefinition(node, source);
			if (definition) {
				raw.push(definition);
			}
		},
	});

	visitor.visit(result.program);

	return buildAncestorChain(raw);
}

function isStringLiteral(node: Expression): node is StringLiteral {
	return node.type === "Literal" && typeof node.value === "string";
}

function isTemplateLiteral(node: Expression): node is TemplateLiteral {
	return node.type === "TemplateLiteral";
}

function extractStringArgument(node: Expression, source: string): string {
	if (isStringLiteral(node)) {
		return node.value;
	}

	if (isTemplateLiteral(node)) {
		if (node.quasis.length === 1 && node.quasis[0] !== undefined) {
			return node.quasis[0].value.raw;
		}

		return source.slice(node.start + 1, node.end - 1);
	}

	return source.slice(node.start, node.end);
}

function isIdentifier(node: Expression): node is IdentifierReference {
	return node.type === "Identifier";
}

function isStaticMemberExpression(node: Expression): node is StaticMemberExpression {
	return node.type === "MemberExpression" && !node.computed;
}

function readCallee(callee: Expression): TestCallee | undefined {
	let mode: TestMode = {};
	let current = callee;
	while (!isIdentifier(current)) {
		if (isStaticMemberExpression(current)) {
			mode = readMode(current.property.name, mode);
			current = current.object;
		} else if (current.type === "CallExpression") {
			current = current.callee;
		} else if (current.type === "TaggedTemplateExpression") {
			current = current.tag;
		} else {
			return undefined;
		}
	}

	return { name: current.name, ...mode };
}

function isFactory(callee: Expression): boolean {
	return isStaticMemberExpression(callee) && FACTORY_MODIFIERS.has(callee.property.name);
}

function extractDefinition(node: CallExpression, source: string): RawTestDefinition | undefined {
	const callee = readCallee(node.callee);
	if (callee === undefined || !ALL_FUNCTIONS.has(callee.name) || isFactory(node.callee)) {
		return undefined;
	}

	const firstArgument = node.arguments[0];
	if (firstArgument === undefined || firstArgument.type === "SpreadElement") {
		return undefined;
	}

	return {
		...callee,
		name: extractStringArgument(firstArgument, source),
		end: node.end,
		start: node.start,
		type: TEST_FUNCTIONS.has(callee.name) ? "test" : "suite",
	};
}
