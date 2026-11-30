export interface SpanNode {
	name: string;
	children: Map<string, SpanNode>;
	closed: boolean;
	count: number;
	elapsedMs: number;
}

export interface CreateSpanTreeOptions {
	onSpanClose: (node: SpanNode, isRoot: boolean) => void;
	onSpanOpen: (node: SpanNode, isRoot: boolean) => void;
}

export interface SpanTree {
	open: (name: string) => () => number;
	record: (name: string, elapsedMs: number) => void;
	readonly roots: Map<string, SpanNode>;
}

export function createSpanTree(
	clock: { now: () => number },
	{ onSpanClose, onSpanOpen }: CreateSpanTreeOptions,
): SpanTree {
	const roots = new Map<string, SpanNode>();
	const stack: Array<SpanNode> = [];

	function nodeFor(name: string): SpanNode {
		const top = stack.at(-1);
		return childOf(top === undefined ? roots : top.children, name);
	}

	function open(name: string): () => number {
		const node = nodeFor(name);
		pushSpan({ node, onSpanOpen, stack });
		return createCloser({ clock, node, onSpanClose, stack });
	}

	function record(name: string, elapsedMs: number): void {
		const node = nodeFor(name);
		node.elapsedMs += elapsedMs;
		node.count += 1;
	}

	return { open, record, roots };
}

export function emitSpanNode(node: SpanNode, sink: (line: string) => void): void {
	emitIndented(node, { depth: 0, sink });
}

export function emitFinalReport(roots: Map<string, SpanNode>, sink: (line: string) => void): void {
	let total = 0;
	for (const root of roots.values()) {
		if (!root.closed) {
			emitSpanNode(root, sink);
		}

		total += Math.round(root.elapsedMs);
	}

	sink(formatSpanLine("TOTAL (host)", total));
}

export function formatPhaseStart(name: string): string {
	return `[TIMING] ${name}: start`;
}

function createCloser({
	clock,
	node,
	onSpanClose,
	stack,
}: {
	clock: { now: () => number };
	node: SpanNode;
	onSpanClose: (node: SpanNode, isRoot: boolean) => void;
	stack: Array<SpanNode>;
}): () => number {
	const start = clock.now();
	return () => {
		const elapsedMs = clock.now() - start;
		node.elapsedMs += elapsedMs;
		node.count += 1;
		// Before notifying: a throwing sink (EPIPE) must not strand this frame.
		node.closed = true;
		stack.pop();
		onSpanClose(node, stack.length === 0);
		return elapsedMs;
	};
}

function pushSpan({
	node,
	onSpanOpen,
	stack,
}: {
	node: SpanNode;
	onSpanOpen: (node: SpanNode, isRoot: boolean) => void;
	stack: Array<SpanNode>;
}): void {
	stack.push(node);
	try {
		onSpanOpen(node, stack.length === 1);
	} catch (err) {
		stack.pop();
		throw err;
	}
}

function childOf(parent: Map<string, SpanNode>, name: string): SpanNode {
	let node = parent.get(name);
	if (node === undefined) {
		node = { name, children: new Map(), closed: false, count: 0, elapsedMs: 0 };
		parent.set(name, node);
	}

	return node;
}

function formatSpanLine(label: string, elapsedMs: number): string {
	return `[TIMING] ${label}: ${String(Math.round(elapsedMs))}ms`;
}

function unmeasuredTimeOf(node: SpanNode): number {
	if (node.children.size === 0) {
		return 0;
	}

	let childrenMs = 0;
	for (const child of node.children.values()) {
		childrenMs += child.elapsedMs;
	}

	return Math.round(node.elapsedMs - childrenMs);
}

function emitIndented(
	node: SpanNode,
	{ depth, sink }: { depth: number; sink: (line: string) => void },
): void {
	const indent = "  ".repeat(depth);
	const occurrences = node.count > 1 ? ` (×${String(node.count)})` : "";
	const line = formatSpanLine(`${indent}${node.name}`, node.elapsedMs);
	sink(`${line}${occurrences}`);
	for (const child of node.children.values()) {
		emitIndented(child, { depth: depth + 1, sink });
	}

	const unmeasuredMs = unmeasuredTimeOf(node);
	if (unmeasuredMs >= 1) {
		sink(formatSpanLine(`${indent}  (unmeasured)`, unmeasuredMs));
	}
}
