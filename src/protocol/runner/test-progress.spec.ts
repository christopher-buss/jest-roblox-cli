import { describe, it } from "vitest";

import generated from "../../../luau/r-engine-protocol.luau";
import {
	renderRengineProtocol,
	rengineProtocolModulePath,
	testProgressSchema,
} from "./test-progress.ts";

describe("test progress protocol", () => {
	it("should keep the generated Luau module up to date", ({ expect }) => {
		expect.assertions(2);

		expect(rengineProtocolModulePath()).toBe("luau/r-engine-protocol.luau");
		expect(generated.replaceAll("\r\n", "\n")).toBe(renderRengineProtocol());
	});

	it("should read test names with line breaks and reject invalid positions", ({ expect }) => {
		expect.assertions(2);

		expect(testProgressSchema.allows(["test-start", "first\nsecond", 1])).toBe(true);
		expect(testProgressSchema.allows(["test-start", "first", 0])).toBe(false);
	});
});
