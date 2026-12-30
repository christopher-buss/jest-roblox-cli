import { isRojoTreeNode } from "@isentinel/rojo-utils";
import type { RojoTreeNode } from "@isentinel/rojo-utils";

import { STAGE_KEY } from "../protocol/payload/staged-place.ts";

export function findStage({ tree }: RojoTreeNode): RojoTreeNode | undefined {
	if (!isRojoTreeNode(tree)) {
		return undefined;
	}

	const serverStorage = tree["ServerStorage"];
	if (!isRojoTreeNode(serverStorage)) {
		return undefined;
	}

	const stage = serverStorage[STAGE_KEY];
	return isRojoTreeNode(stage) ? stage : undefined;
}
