import { describe, it } from "vitest";

import { RUN_ONCE_SOURCE } from "./run-once-source.ts";

describe("run-once source", () => {
	it("should hold a module with run and the protocol error codes", ({ expect }) => {
		expect.assertions(2);

		expect(RUN_ONCE_SOURCE).toContain("function module.run(");
		expect(RUN_ONCE_SOURCE).toContain("errorCodes = Protocol.errorCodes");
	});
});
