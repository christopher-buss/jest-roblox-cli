import fs from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";

import { readHarness, spawnHarness } from "#test/helpers/luau/lute-harness.ts";

const REPOSITORY_DIRECTORY = path.resolve(import.meta.dirname, "../..");
const PLUGIN_SOURCE = fs.readFileSync(
	path.join(REPOSITORY_DIRECTORY, "plugin/src/test-in-run-mode.server.luau"),
	"utf8",
);
const EDIT_PLUGIN_SOURCE = fs.readFileSync(
	path.join(REPOSITORY_DIRECTORY, "plugin/src/init.server.luau"),
	"utf8",
);
const HARNESS_SOURCE = readHarness("plugin-session-ownership");

function moduleFactories(): string {
	const visited = new Set<string>();
	const factories: Array<string> = [];
	function visit(modulePath: string): void {
		if (visited.has(modulePath)) {
			return;
		}

		visited.add(modulePath);
		const source = fs.readFileSync(
			path.join(REPOSITORY_DIRECTORY, "luau", `${modulePath}.luau`),
			"utf8",
		);
		const imports: Array<string> = [];
		for (const match of source.matchAll(/require\("(\.[^"]+)"\)/gu)) {
			const importPath = match[1]!;
			const dependencyPath = path.posix.normalize(
				path.posix.join(path.posix.dirname(modulePath), importPath),
			);
			visit(dependencyPath);
			imports.push(`[${JSON.stringify(importPath)}] = ${JSON.stringify(dependencyPath)}`);
		}

		factories.push(`factories[${JSON.stringify(modulePath)}] = function()
local imports = { ${imports.join(", ")} }
local require = function(request) return loadModule(imports[request] or request) end
${source}
end`);
	}

	visit("envelope");
	visit("protocol");
	visit("vm-parallel");
	visit("staging/embedded-runner");
	return factories.join("\n");
}

const MODULE_FACTORIES = moduleFactories();

const MARKED_WORKSPACE_REQUEST =
	"{ test = true, protocolVersion = 13, workspace = { entries = {} } }";

const READY_CHANNEL = 'readyChannel = { requestId = "request-456", url = "ws://127.0.0.1:3001" }';

const ATTACHED_REQUEST = `{ test = true, protocolVersion = 13, workspace = { entries = {} }, ${READY_CHANNEL} }`;

interface RunState {
	copies?: ReadonlyArray<{ beforeTheFix?: boolean; key?: string }>;
	edit?: boolean;
	resumesLastWaiterFirst?: boolean;
	runningAfter?: number;
	workSeconds?: number;
}

interface SessionOptions {
	assertion: string;
	failsSocket?: boolean;
	replicatedStorageRunClaim?: string;
	request: string;
	runClaim?: string;
	runState?: RunState;
	sideChannelPayload?: string;
}

function luauRunState({
	copies = [{}],
	edit = false,
	resumesLastWaiterFirst = false,
	runningAfter = 0,
	workSeconds = 0,
}: RunState): string {
	const after = runningAfter === Infinity ? "math.huge" : runningAfter.toString();
	const luauCopies = copies.map(({ key, beforeTheFix = false }) => {
		const luauKey = key === undefined ? "nil" : JSON.stringify(key);
		return `{ beforeTheFix = ${beforeTheFix.toString()}, key = ${luauKey} }`;
	});
	return `{ copies = { ${luauCopies.join(", ")} }, edit = ${edit.toString()}, resumesLastWaiterFirst = ${resumesLastWaiterFirst.toString()}, runningAfter = ${after}, workSeconds = ${workSeconds.toString()} }`;
}

function runSession({
	assertion,
	failsSocket = false,
	replicatedStorageRunClaim = "nil",
	request,
	runClaim = "nil",
	runState = {},
	sideChannelPayload = "nil",
}: SessionOptions): string {
	return spawnHarness(
		"plugin-session-ownership-",
		HARNESS_SOURCE.replace("__REQUEST__", () => request)
			.replace("__SIDE_CHANNEL_PAYLOAD__", () => sideChannelPayload)
			.replace("__RUN_CLAIM__", () => runClaim)
			.replace("__REPLICATED_STORAGE_RUN_CLAIM__", () => replicatedStorageRunClaim)
			.replace("__FAILS_SOCKET__", () => failsSocket.toString())
			.replace("__RUN_STATE__", () => luauRunState(runState))
			.replace("__MODULES__", () => MODULE_FACTORIES)
			.replace("__PLUGIN__", () => PLUGIN_SOURCE)
			.replace("__ASSERTION__", () => assertion),
	);
}

const KEYED_REQUEST =
	'{ test = true, protocolVersion = 13, pluginKey = "asked-key", workspace = { entries = {} } }';

const ASKED_COPY_ANSWERED = `assert(#results == 1, "The run must end once")
local output = HttpService:JSONDecode(results[1].jestOutput)
assert(results[1].pluginKey == "asked-key" and output.entries ~= nil,
    "Copy " .. tostring(results[1].pluginKey) .. " answered: " .. tostring(output.err))`;

function hasLog(pattern: string): string {
	return `(function()
    for _, line in logs do
        if string.find(line, ${JSON.stringify(pattern)}) then return true end
    end
    return false
end)()`;
}

describe("plugin-session-ownership", () => {
	describe("studio plugin copies that share one run", () => {
		it("should leave the run to the asked copy when its work holds the thread past the wait of another copy", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: ASKED_COPY_ANSWERED,
					request: KEYED_REQUEST,
					runState: {
						copies: [{ key: "other-key" }, { key: "asked-key" }],
						workSeconds: 5,
					},
				}),
			).toContain("ALL OK");
		});

		it("should read the claim once more when the wait ends, for an asked copy that claims and then holds the thread", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: `${ASKED_COPY_ANSWERED}
assert(${hasLog("^%[jest%-roblox%] plugin other%-key stands down")}, "The copy that stood down logged nothing")`,
					request: KEYED_REQUEST,
					runState: {
						copies: [{ key: "other-key" }, { key: "asked-key", beforeTheFix: true }],
						workSeconds: 5,
					},
				}),
			).toContain("ALL OK");
		});

		it("should make a copy released before the fix stand down before the asked copy holds the thread", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: `${ASKED_COPY_ANSWERED}
assert(${hasLog("^%[jest%-roblox%] plugin asked%-key claims the run")}, "The copy that claimed the run logged nothing")`,
					request: KEYED_REQUEST,
					runState: {
						copies: [{ key: "other-key", beforeTheFix: true }, { key: "asked-key" }],
						workSeconds: 5,
					},
				}),
			).toContain("ALL OK");
		});

		it("should make a copy released before the fix stand down when the scheduler resumes the asked copy first", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: ASKED_COPY_ANSWERED,
					request: KEYED_REQUEST,
					runState: {
						copies: [{ key: "other-key", beforeTheFix: true }, { key: "asked-key" }],
						resumesLastWaiterFirst: true,
						workSeconds: 5,
					},
				}),
			).toContain("ALL OK");
		});

		it("should report the mismatch, and log how long it waited, when no copy claims the run", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: `assert(#results == 1 and results[1].pluginKey == "other-key", "The mismatch was not reported once")
local output = HttpService:JSONDecode(results[1].jestOutput)
assert(output.success == false and string.find(output.err, "plugin key mismatch", 1, true), output.err)
assert(elapsed >= 3 and elapsed < 3.1, "The copy waited " .. elapsed .. " s")
assert(${hasLog("^%[jest%-roblox%] plugin other%-key reports a mismatch after 3%.%ds with no run claim")}, "The copy that reported logged nothing")`,
					request: KEYED_REQUEST,
					runState: { copies: [{ key: "other-key" }] },
				}),
			).toContain("ALL OK");
		});
	});

	describe("studio plugin session ownership", () => {
		it("should leave an unmarked nativeAudit session to its caller", ({ expect }) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion:
						'assert(#results == 0, "Unmarked nativeAudit session called EndTest")',
					request: '{ nativeAudit = "request-123" }',
				}),
			).toContain("ALL OK");
		});

		it("should ignore an unmarked session even when its protocol matches", ({ expect }) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion:
						'assert(#results == 0, "Unmarked matching-protocol session called EndTest")',
					request: "{ protocolVersion = 13 }",
				}),
			).toContain("ALL OK");
		});

		it("should ignore scalar session arguments", ({ expect }) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: 'assert(#results == 0, "Scalar session called EndTest")',
					request: "42",
				}),
			).toContain("ALL OK");
		});

		it("should ignore a session whose test marker is false", ({ expect }) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: 'assert(#results == 0, "False-marker session called EndTest")',
					request: "{ test = false, protocolVersion = 13 }",
				}),
			).toContain("ALL OK");
		});

		it("should ignore a session whose test marker is a truthy string", ({ expect }) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: 'assert(#results == 0, "String-marker session called EndTest")',
					request: '{ test = "true", protocolVersion = 13 }',
				}),
			).toContain("ALL OK");
		});

		it("should reject a marked session missing its protocol version", ({ expect }) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: `assert(#results == 1, "Marked missing-protocol session must end")
local output = HttpService:JSONDecode(results[1].jestOutput)
assert(output.success == false and string.find(output.err, "protocol version mismatch", 1, true), output.err)`,
					request: "{ test = true }",
				}),
			).toContain("ALL OK");
		});

		it("should reject a marked session with a mismatched protocol version", ({ expect }) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: `assert(#results == 1, "Marked mismatched-protocol session must end")
local output = HttpService:JSONDecode(results[1].jestOutput)
assert(output.success == false and string.find(output.err, "CLI v9", 1, true), output.err)`,
					request: "{ test = true, protocolVersion = 9 }",
				}),
			).toContain("ALL OK");
		});

		it("should reject a marked session asking for a different plugin key", ({ expect }) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: `assert(#results == 1, "Marked mismatched-key session must end")
local output = HttpService:JSONDecode(results[1].jestOutput)
assert(output.success == false and string.find(output.err, "plugin key mismatch", 1, true), output.err)`,
					request:
						'{ test = true, protocolVersion = 13, pluginKey = "another-installed-plugin" }',
				}),
			).toContain("ALL OK");
		});

		it("should run an attached session that names this copy by its plugin name", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: `assert(#results == 1, "The named copy must end the session")
local output = HttpService:JSONDecode(results[1].jestOutput)
assert(output.entries ~= nil and #output.entries == 0, output.err or "Expected an empty workspace result")`,
					request:
						'{ test = true, protocolVersion = 13, pluginKey = "user_JestRobloxRunner.rbxm", workspace = { entries = {} } }',
				}),
			).toContain("ALL OK");
		});

		it("should leave an attached session that names another copy to the copy that claimed it", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion:
						'assert(#results == 0, "A copy answered an attached run that names another copy")',
					request:
						'{ test = true, protocolVersion = 13, pluginKey = "user_AnotherCopy.rbxm", workspace = { entries = {} } }',
					runClaim: "13",
				}),
			).toContain("ALL OK");
		});

		it("should return an embedded workspace result for a marked session", ({ expect }) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: `assert(#results == 1, "Marked workspace session must end")
local output = HttpService:JSONDecode(results[1].jestOutput)
assert(output.entries ~= nil and #output.entries == 0 and output.bailed == nil and output.deferred == nil,
    output.err or "Expected an empty workspace result")`,
					request: MARKED_WORKSPACE_REQUEST,
				}),
			).toContain("ALL OK");
		});

		it("should ignore an unmarked payload recovered through the nil relay", ({ expect }) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion:
						'assert(#results == 0 and #relayedResults == 0, "Unmarked nil-relay payload ended the session")',
					request: "nil",
					sideChannelPayload: '{ nativeAudit = "request-123", protocolVersion = 13 }',
				}),
			).toContain("ALL OK");
		});

		it("should leave the socket to the copy a recovered payload asks for", ({ expect }) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion:
						'assert(socketsOpened == 0, "A copy with another key opened the studio-cli socket")',
					request: "nil",
					sideChannelPayload:
						'{ test = true, protocolVersion = 13, pluginKey = "another-installed-plugin" }',
				}),
			).toContain("ALL OK");
		});

		it("should relay an embedded workspace result for a recovered marked payload", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: `assert(#results == 0 and #relayedResults == 1, "Marked nil-relay payload must return through the socket")
local frame = relayedResults[1]
local output = HttpService:JSONDecode(frame.jestOutput)
assert(frame.requestId == "request-123" and output.entries ~= nil and #output.entries == 0,
    output.err or "Expected a relayed workspace result")`,
					request: "nil",
					sideChannelPayload: MARKED_WORKSPACE_REQUEST,
				}),
			).toContain("ALL OK");
		});

		it("should clear the side channel on ServerStorage, which keeps long string attributes under Server Authority", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: `assert(#relayedResults == 1, "Marked nil-relay payload must return through the socket")
assert(serverStorageAttributes[Studio.sideChannelAttribute] == nil, "The side channel was not cleared on ServerStorage")`,
					request: "nil",
					sideChannelPayload: MARKED_WORKSPACE_REQUEST,
				}),
			).toContain("ALL OK");
		});

		it("should claim the run on ServerStorage and on ReplicatedStorage, where copies up to protocol v12 wait for it", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: `assert(#results == 1, "Marked workspace session must end")
assert(serverStorageAttributes[Studio.runClaimAttribute] == Studio.protocolVersion, "The run was not claimed on ServerStorage")
assert(replicatedStorageAttributes[Studio.runClaimAttribute] == Studio.protocolVersion, "The run was not claimed on ReplicatedStorage")`,
					request: MARKED_WORKSPACE_REQUEST,
				}),
			).toContain("ALL OK");
		});

		it("should defer a mismatched session to a protocol v12 copy that claimed the run on ReplicatedStorage", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion:
						'assert(#results == 0, "A mismatched copy answered a run a v12 copy claimed")',
					replicatedStorageRunClaim: "12",
					request: "{ test = true, protocolVersion = 12 }",
				}),
			).toContain("ALL OK");
		});

		it("should defer a mismatched session to a copy that claimed the run on ServerStorage", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion:
						'assert(#results == 0, "A mismatched copy answered a run another copy claimed")',
					request: "{ test = true, protocolVersion = 9 }",
					runClaim: "true",
				}),
			).toContain("ALL OK");
		});

		it("should run a marked session whose play server starts running after the plugin", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: `assert(#results == 1, "A session that started running late must end")
local output = HttpService:JSONDecode(results[1].jestOutput)
assert(output.entries ~= nil and #output.entries == 0, output.err or "Expected an empty workspace result")`,
					request: MARKED_WORKSPACE_REQUEST,
					runState: { runningAfter: 1.5 },
				}),
			).toContain("ALL OK");
		});

		it("should stay out of the edit data model", ({ expect }) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion:
						'assert(#results == 0 and testArgsReads == 0, "The edit data model read the test arguments")',
					request: MARKED_WORKSPACE_REQUEST,
					runState: { edit: true, runningAfter: Infinity },
				}),
			).toContain("ALL OK");
		});

		it("should warn when the play server of a studio-cli run never starts running", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: `assert(#results == 0 and testArgsReads == 0 and socketsOpened == 0, "A session that never ran went on")
assert(#warnings == 1 and string.find(warnings[1], "did not start running", 1, true), "A copy that gave up said nothing")
table.clear(warnings)`,
					request: MARKED_WORKSPACE_REQUEST,
					runState: { runningAfter: Infinity },
					sideChannelPayload: MARKED_WORKSPACE_REQUEST,
				}),
			).toContain("ALL OK");
		});

		it("should give up quietly on a play server outside a studio-cli run that never starts running", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion:
						'assert(#results == 0 and testArgsReads == 0, "A session that never ran read the test arguments")',
					request: MARKED_WORKSPACE_REQUEST,
					runState: { runningAfter: Infinity },
				}),
			).toContain("ALL OK");
		});

		it("should report to the CLI of an attached run that the play server is ready for tests", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: `assert(#results == 1, "An attached session must end through EndTest")
assert(#readyReports == 1, "The play server sent no ready report")
assert(readyReports[1].requestId == "request-456", "The ready report names another run")
assert(readyReports[1].url == "ws://127.0.0.1:3001", "The ready report went to another socket")`,
					request: ATTACHED_REQUEST,
				}),
			).toContain("ALL OK");
		});

		it("should run the tests of an attached run whose ready socket does not open", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion: `assert(#results == 1, "A session with no ready socket must still end")
local output = HttpService:JSONDecode(results[1].jestOutput)
assert(output.entries ~= nil and #output.entries == 0, output.err or "Expected an empty workspace result")`,
					failsSocket: true,
					request: ATTACHED_REQUEST,
				}),
			).toContain("ALL OK");
		});

		it("should open no socket for a run that names no ready channel", ({ expect }) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion:
						'assert(#results == 1 and socketsOpened == 0, "A run with no ready channel opened a socket")',
					request: MARKED_WORKSPACE_REQUEST,
				}),
			).toContain("ALL OK");
		});

		it("should leave the ready report to a copy that can serve the run", ({ expect }) => {
			expect.assertions(1);

			expect(
				runSession({
					assertion:
						'assert(socketsOpened == 0, "A copy that cannot serve the run reported that it was ready")',
					request: `{ test = true, protocolVersion = 9, ${READY_CHANNEL} }`,
				}),
			).toContain("ALL OK");
		});

		it("should hand the ready channel from the edit plugin to the run-mode plugin", ({
			expect,
		}) => {
			expect.assertions(2);

			expect(EDIT_PLUGIN_SOURCE).toContain(
				"payload.readyChannel = { requestId = message.requestId, url = url }",
			);
			expect(PLUGIN_SOURCE).toContain("testArgs.readyChannel");
		});
	});
});
