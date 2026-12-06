import { scope } from "arktype";
import * as cp from "node:child_process";
import * as fs from "node:fs";

const VERBATIM_PREFIX = /^\/\/\?\//u;

export interface SourcemapNode {
	name: string;
	children?: Array<SourcemapNode>;
	filePaths?: Array<string>;
}

const sourcemapNodeSchema = scope({
	sourcemapNode: {
		"name": "string",
		"children?": "sourcemapNode[]",
		"filePaths?": "string[]",
	},
}).export().sourcemapNode;

export function readSourcemap(projectPath: string): SourcemapNode {
	const output = cp.execFileSync(
		"rojo",
		["sourcemap", projectPath, "--absolute", "--include-non-scripts"],
		{ encoding: "utf-8", timeout: 30_000, windowsHide: true },
	);
	return sourcemapNodeSchema.assert(JSON.parse(output));
}

export function namedNodes(node: SourcemapNode, name: string): Array<SourcemapNode> {
	return collectNodes(node, (candidate) => candidate.name === name);
}

export function nodesBuiltFrom(node: SourcemapNode, filePath: string): Array<SourcemapNode> {
	const target = samePath(filePath);
	return collectNodes(node, (candidate) => {
		return (candidate.filePaths ?? []).some((each) => samePath(each) === target);
	});
}

export function childNames(node: SourcemapNode): Array<string> {
	const children = node.children ?? [];
	return children.map((child) => child.name);
}

export function descend(node: SourcemapNode, ...names: Array<string>): SourcemapNode | undefined {
	return names.reduce<SourcemapNode | undefined>(
		(current, name) => (current?.children ?? []).find((child) => child.name === name),
		node,
	);
}

function collectNodes(
	node: SourcemapNode,
	accepts: (candidate: SourcemapNode) => boolean,
): Array<SourcemapNode> {
	const found = accepts(node) ? [node] : [];
	const children = node.children ?? [];
	for (const child of children) {
		found.push(...collectNodes(child, accepts));
	}

	return found;
}

function samePath(filePath: string): string {
	return fs.realpathSync.native(filePath).replaceAll("\\", "/").replace(VERBATIM_PREFIX, "");
}
