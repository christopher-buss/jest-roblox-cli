import { isOptionalPath, isRojoTreeNode } from "@isentinel/rojo-utils";
import type { RojoTreeNode } from "@isentinel/rojo-utils";

export function isTreeNode(value: RojoTreeNode[string]): value is RojoTreeNode {
	return isRojoTreeNode(value) && !isOptionalPath(value);
}

export function isProperties(value: RojoTreeNode[string]): value is JSONObject {
	// oxlint-disable-next-line typescript/no-unnecessary-condition -- runtime JSON may be null
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
