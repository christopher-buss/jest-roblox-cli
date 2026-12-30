import { describe, it } from "vitest";

import { fillPlaceholders, readHarness, spawnHarness } from "#test/helpers/luau/lute-harness.ts";
import { readLuauModule, readLuauTree } from "#test/helpers/workspace/luau-source.ts";

const PLUGIN_SOURCE = readLuauModule("../plugin/src/init.server.luau");

describe("edit-mode plugin attached run under lute", () => {
	it("should name its own copy in the run that it starts", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(readHarness("plugin-attached-run"), {
			__ENVELOPE_MODULE__: readLuauTree("envelope.luau", new Set()),
			__PROTOCOL_MODULE__: readLuauModule("protocol.luau"),
			__RECONNECT_LOOP_MODULE__: readLuauModule("../plugin/src/reconnect-loop.luau"),
			__SOCKET_URL_MODULE__: readLuauModule("../plugin/src/socket-url.luau"),
		}).replace(
			"__PLUGIN__",
			() => `function(game, require, script, plugin, task, Enum)\n${PLUGIN_SOURCE}\nend`,
		);

		expect(spawnHarness("plugin-attached-run-", script)).toContain("ALL OK");
	});
});
