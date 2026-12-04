import { describe, it } from "vitest";

import { withoutWhitespace } from "./without-whitespace.ts";

describe(withoutWhitespace, () => {
	it("should drop spaces, tabs and line breaks", ({ expect }) => {
		expect.assertions(1);

		expect(withoutWhitespace("{\n\ta = 1,\n\tb = 2,\n}\n")).toBe("{a=1,b=2,}");
	});
});
