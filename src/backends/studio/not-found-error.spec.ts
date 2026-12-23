import { describe, it } from "vitest";

import { StudioNotFoundError } from "./not-found-error.ts";

describe(StudioNotFoundError, () => {
	it("should keep the message and the cause", ({ expect }) => {
		expect.assertions(2);

		const cause = new Error("ENOENT: no such file or directory");
		const error = new StudioNotFoundError("Roblox Studio not found.", { cause });

		expect(error.message).toBe("Roblox Studio not found.");
		expect(error.cause).toBe(cause);
	});
});
