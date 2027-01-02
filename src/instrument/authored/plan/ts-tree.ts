import type { Node, Program } from "@oxc-project/types";

import type { Comment, VisitorObject } from "oxc-parser";
import { parseSync, Visitor, visitorKeys } from "oxc-parser";

export interface SourceRange {
	readonly end: number;
	readonly start: number;
}

interface TsTree {
	readonly childrenOf: (node: Node) => ReadonlyArray<Node>;
	readonly ignoredRanges: ReadonlyArray<SourceRange>;
	readonly program: Program;
}

type IgnoreHint = "else" | "if" | "next";

const IGNORE_DIRECTIVE = /^\s*cov\s+ignore\s+(else|if|next)\b/u;
const WHITESPACE = /\s/u;

const TYPE_ONLY_CHILDREN = new Set([
	"Decorator",
	"TSTypeAnnotation",
	"TSTypeParameterDeclaration",
	"TSTypeParameterInstantiation",
]);

class TreeIndex {
	private readonly open: Array<Node> = [];
	private readonly program: Program;

	private skipped = 0;

	public readonly children = new Map<Node, Array<Node>>();
	public readonly enter = (node: Node): void => {
		this.skipped += TYPE_ONLY_CHILDREN.has(node.type) ? 1 : 0;
		if (node === this.program || this.skipped > 0) {
			return;
		}

		const parent = this.open.at(-1) ?? this.program;
		this.children.set(parent, [...(this.children.get(parent) ?? []), node]);
		if (!this.outermostAt.has(node.start)) {
			this.outermostAt.set(node.start, node);
		}

		this.open.push(node);
	};
	public readonly exit = (node: Node): void => {
		if (this.skipped === 0) {
			this.open.pop();
		}

		this.skipped -= TYPE_ONLY_CHILDREN.has(node.type) ? 1 : 0;
	};
	public readonly outermostAt = new Map<number, Node>();

	constructor(program: Program) {
		this.program = program;
	}
}

export function readTsTree(source: string): TsTree {
	const { comments, program } = parseSync("source.ts", source);
	const { children, outermostAt } = indexTree(program);
	return {
		childrenOf: (node) => children.get(node) ?? [],
		ignoredRanges: readIgnoreDirectives({ comments, source }).flatMap(({ hint, target }) => {
			const node = outermostAt.get(target);
			const range = node === undefined ? undefined : ignoredRangeOf(node, hint);
			return range === undefined ? [] : [range];
		}),
		program,
	};
}

function indexTree(program: Program): TreeIndex {
	const index = new TreeIndex(program);
	const handlers = Object.fromEntries(
		Object.keys(visitorKeys).flatMap((type) => [
			[type, index.enter],
			[`${type}:exit`, index.exit],
		]),
	) satisfies VisitorObject;
	const visitor = new Visitor(handlers);
	visitor.visit(program);
	return index;
}

function skipTrivia(
	{ comments, source }: { comments: ReadonlyArray<Comment>; source: string },
	from: number,
): number {
	let cursor = from;
	for (;;) {
		const at = cursor;
		const comment = comments.find((candidate) => candidate.start === at);
		if (comment !== undefined) {
			cursor = comment.end;
		} else if (WHITESPACE.test(source.charAt(cursor))) {
			cursor++;
		} else {
			return cursor;
		}
	}
}

function readIgnoreDirectives(text: {
	comments: ReadonlyArray<Comment>;
	source: string;
}): Array<{ hint: IgnoreHint; target: number }> {
	return text.comments.flatMap((comment) => {
		const hint = IGNORE_DIRECTIVE.exec(comment.value)?.[1];
		if (hint !== "else" && hint !== "if" && hint !== "next") {
			return [];
		}

		return [{ hint, target: skipTrivia(text, comment.end) }];
	});
}

function ignoredRangeOf(node: Node, hint: IgnoreHint): SourceRange | undefined {
	if (hint === "next") {
		return { end: node.end, start: node.start };
	}

	if (node.type !== "IfStatement") {
		return undefined;
	}

	if (hint === "if") {
		return { end: node.consequent.end, start: node.consequent.start };
	}

	let last = node;
	while (last.alternate?.type === "IfStatement") {
		last = last.alternate;
	}

	return last.alternate === null
		? { end: last.end, start: last.end }
		: { end: last.alternate.end, start: last.alternate.start };
}
