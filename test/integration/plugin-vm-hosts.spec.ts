import { type } from "arktype";
import { describe, it } from "vitest";

import { VM_HOST_POOL_SIZE } from "#src/protocol/backends/studio.ts";
import pluginProjectSource from "../../plugin/plugin.project.json?raw";

const nodeSchema = type({ "$className?": "string" }).or("string");

const pluginProject = type({ tree: { vmHosts: { "[string]": nodeSchema } } }).assert(
	JSON.parse(pluginProjectSource),
);

function isActor(node: typeof nodeSchema.infer): boolean {
	return typeof node === "object" && node.$className === "Actor";
}

describe("plugin VM hosts", () => {
	it("should build as many host Actors as VM_HOST_POOL_SIZE", ({ expect }) => {
		expect.assertions(1);

		const actors = Object.values(pluginProject.tree.vmHosts).filter(isActor);

		expect(actors).toHaveLength(VM_HOST_POOL_SIZE);
	});
});
