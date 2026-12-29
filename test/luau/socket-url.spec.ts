import { describe, it } from "vitest";

import { fillPlaceholders, readHarness, spawnHarness } from "#test/helpers/luau/lute-harness.ts";
import { readLuauModule } from "#test/helpers/workspace/luau-source.ts";

describe("edit-mode plugin socket url under lute", () => {
	it("should dial the port the place names, or the default", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(readHarness("socket-url"), {
			__MODULE__: readLuauModule("../plugin/src/socket-url.luau"),
			__PROTOCOL_MODULE__: readLuauModule("protocol.luau"),
		});

		expect(spawnHarness("socket-url-", script)).toContain("ALL OK");
	});
});
