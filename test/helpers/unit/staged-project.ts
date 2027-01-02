import type { MemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { isRojoTreeNode } from "@isentinel/rojo-utils";
import type { RojoTreeNode } from "@isentinel/rojo-utils";

import { type } from "arktype";
import { assert } from "vitest";

import { SHARED_POOL_ATTRIBUTE, STAGE_KEY } from "#src/protocol/payload/staged-place.ts";

export const stagedProjectSchema = type({
	"[string]": "unknown",
	"tree": type({
		"$className?": "string",
		"$ignoreUnknownInstances?": "boolean",
		"$path?": ["string", "|", { optional: "string" }],
		"$properties?": "object",
	})
		.narrow((value, context) => {
			return (
				!Array.isArray(value) ||
				context.reject({ actual: "an array", expected: "an object" })
			);
		})
		.as<RojoTreeNode>(),
});

export function seed(files: Record<string, string> = {}): MemoryFileSystem {
	return createMemoryFileSystem(files);
}

export function stagedProject(stage: RojoTreeNode, globIgnorePaths?: Array<string>): string {
	return JSON.stringify({
		...(globIgnorePaths === undefined ? {} : { globIgnorePaths }),
		name: "jest-roblox-workspace",
		tree: {
			$className: "DataModel",
			ServerStorage: { $className: "ServerStorage", [STAGE_KEY]: stage },
		},
	});
}

export function staged(
	{ tree }: typeof stagedProjectSchema.infer,
	...keys: Array<string>
): RojoTreeNode | undefined {
	return ["ServerStorage", STAGE_KEY, ...keys].reduce<RojoTreeNode | undefined>(
		(current, key) => (current === undefined ? undefined : child(current, key)),
		tree,
	);
}

export function mountOf(
	project: typeof stagedProjectSchema.infer,
	...keys: Array<string>
): string | undefined {
	const value = staged(project, ...keys)?.$path;
	return typeof value === "string" ? value : undefined;
}

export function poolKeyOf(node: RojoTreeNode | undefined): string | undefined {
	const attributes = node?.["$attributes"];
	if (attributes === undefined) {
		return undefined;
	}

	assert(isRojoTreeNode(attributes), "expected $attributes to be a node");

	const value = attributes[SHARED_POOL_ATTRIBUTE];
	return typeof value === "string" ? value : undefined;
}

function child(node: RojoTreeNode, key: string): RojoTreeNode | undefined {
	const value = node[key];
	if (value === undefined) {
		return undefined;
	}

	assert(isRojoTreeNode(value), `expected a tree node at "${key}"`);
	return value;
}
