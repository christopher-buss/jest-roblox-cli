import { describe, it } from "vitest";

import { nodePorts } from "./ports.ts";

describe(nodePorts, () => {
	it("should give every port", ({ expect }) => {
		expect.assertions(2);

		const ports = nodePorts();

		expect(Object.keys(ports).toSorted()).toStrictEqual([
			"childProcess",
			"fileSystem",
			"importScript",
			"resolvePackage",
			"temporaryDirectory",
		]);
		expect(ports.childProcess.execFile).toBeFunction();
	});
});
