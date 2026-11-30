import * as fs from "node:fs";

export interface PlaceNode {
	name: string;
	children: Array<PlaceNode>;
	instanceClass: string;
}

const ITEM_TOKEN = /<Item\s+class="([^"]+)"[^>]*>|<\/Item>|<string name="Name">([^<]*)</g;

const ROOT_NAME = "the place";

export function readPlaceTree(placeFile: string): PlaceNode {
	const root: PlaceNode = { name: ROOT_NAME, children: [], instanceClass: "DataModel" };
	const parents: Array<PlaceNode> = [];
	let current = root;
	let isNamed = true;

	for (const [, opened, name] of fs.readFileSync(placeFile, "utf-8").matchAll(ITEM_TOKEN)) {
		if (opened !== undefined) {
			const node: PlaceNode = { name: "", children: [], instanceClass: opened };
			current.children.push(node);
			parents.push(current);
			current = node;
			isNamed = false;
		} else if (name === undefined) {
			current = parents.pop() ?? root;
			isNamed = true;
		} else if (!isNamed) {
			current.name = name;
			isNamed = true;
		}
	}

	return root;
}

export function nodeAt(root: PlaceNode, names: ReadonlyArray<string>): PlaceNode {
	let cursor = root;
	for (const name of names) {
		const child = cursor.children.find((entry) => entry.name === name);
		if (child === undefined) {
			throw new Error(`no "${name}" under ${cursor.name} on the way to ${names.join(".")}`);
		}

		cursor = child;
	}

	return cursor;
}

export function descendants(node: PlaceNode): Array<PlaceNode> {
	return node.children.flatMap((child) => {
		return [child, ...descendants(child)];
	});
}
