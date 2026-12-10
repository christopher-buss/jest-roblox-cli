import { type Type, type } from "arktype";

export const STUDIO_PROTOCOL_VERSION = 12;

/** The port the Studio plugin connects to when none is set. */
export const DEFAULT_STUDIO_PORT = 3001;

export const STUDIO_PORT_ATTRIBUTE = "JEST_ROBLOX_PORT";

/**
 * Name of the StringValue under ReplicatedStorage that hands a run to the
 * run-mode plugin when `ExecuteRunModeAsync` returns nil. Not an attribute: a
 * game script cannot set a string attribute longer than 50 characters.
 */
export const RUN_SIDE_CHANNEL_VALUE = "JestRobloxRunSideChannel";

export const RUN_TESTS_ACTION = "run_tests";

export interface StudioConfigEntry<Argv> {
	config: Argv;
	runtimeStubMounts: Array<string>;
}

export const VM_HOST_POOL_SIZE = 4;

export const PLUGIN_KEY_MODULE = "pluginKey";

export const PLUGIN_VERSION_MODULE = "version";

export const VM_HOST_READY_ATTRIBUTE = "JestRobloxVmHostReady";

export const STUDIO_FRAME: {
	readonly hello: "hello";
	readonly nilRelay: "nilRelay";
	readonly nilReturn: "nilReturn";
	readonly pluginReady: "pluginReady";
	readonly results: "results";
	readonly started: "started";
	readonly versionMismatch: "version_mismatch";
} = {
	hello: "hello",
	nilRelay: "nilRelay",
	nilReturn: "nilReturn",
	pluginReady: "pluginReady",
	results: "results",
	started: "started",
	versionMismatch: "version_mismatch",
};

export const RUNNING_WAIT_SECONDS = 10;

export const NIL_RETURN_PLUGIN_WAIT_MS = 30_000;

export const NIL_RELAY_WAIT_SECONDS = 60;

export interface HelloFrame {
	pluginName?: string | undefined;
	pluginVersion?: string | undefined;
	protocolVersion: number;
	type: typeof STUDIO_FRAME.hello;
}

export interface ResultsFrame {
	gameOutput?: string;
	jestOutput: string;
	pluginKey?: string;
	pluginVersion?: string;
	protocolVersion?: number;
	requestId: string;
	type: typeof STUDIO_FRAME.results;
}

export interface VersionMismatchFrame {
	actualVersion: number;
	expectedVersion: number;
	requestId: string;
	type: typeof STUDIO_FRAME.versionMismatch;
}

interface RequestFrame<Kind extends string> {
	requestId: string;
	type: Kind;
}

export const helloFrameSchema: Type<HelloFrame> = type({
	"pluginName?": "string",
	"pluginVersion?": "string",
	"protocolVersion": "number",
	"type": "'hello'",
});

export const resultsFrameSchema: Type<ResultsFrame> = type({
	"gameOutput?": "string",
	"jestOutput": "string",
	"pluginKey?": "string",
	"pluginVersion?": "string",
	"protocolVersion?": "number",
	"requestId": "string",
	"type": "'results'",
});

export const versionMismatchFrameSchema: Type<VersionMismatchFrame> = type({
	actualVersion: "number",
	expectedVersion: "number",
	requestId: "string",
	type: "'version_mismatch'",
});

export const startedFrameSchema: Type<RequestFrame<typeof STUDIO_FRAME.started>> = type({
	requestId: "string",
	type: "'started'",
});

export const nilReturnFrameSchema: Type<RequestFrame<typeof STUDIO_FRAME.nilReturn>> = type({
	requestId: "string",
	type: "'nilReturn'",
});

export const pluginReadyFrameSchema: Type<RequestFrame<typeof STUDIO_FRAME.pluginReady>> = type({
	requestId: "string",
	type: "'pluginReady'",
});

export function encodeNilRelayFrame(requestId: string): string {
	return JSON.stringify({ requestId, type: STUDIO_FRAME.nilRelay });
}
