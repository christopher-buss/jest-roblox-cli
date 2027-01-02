import type { Node, Program } from "@oxc-project/types";

import { readTsTree } from "#src/instrument/authored/plan/ts-tree.ts";

export function parseTree(source: string): {
	childrenOf: (node: Node) => ReadonlyArray<Node>;
	program: Program;
} {
	const { childrenOf, program } = readTsTree(source);
	return { childrenOf, program };
}
