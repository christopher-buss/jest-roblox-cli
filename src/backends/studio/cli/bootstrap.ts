import * as path from "node:path";
import type { Except } from "type-fest";

import type { FileSystem } from "../../../file-system/file-system.ts";
import { normalizeWindowsPath } from "../../../paths/normalize-windows-path.ts";
import {
	RUN_SIDE_CHANNEL_ATTRIBUTE,
	STUDIO_FRAME,
	STUDIO_PROTOCOL_VERSION,
} from "../../../protocol/backends/studio.ts";
import { encodeRunFailure, luauRunFailure } from "../../../protocol/envelope.ts";
import { luauLongString } from "../../../protocol/payload/long-string.ts";
import {
	buildRunPayload,
	type RunPayload,
	type RunPayloadRequest,
} from "../plugin/plugin-payload.ts";

type StudioCliPayload = RunPayload & {
	pluginKey?: string;
	protocolVersion: typeof STUDIO_PROTOCOL_VERSION;
	test: true;
};

const SOCKET_LINGER_SECONDS = 30;

const NO_RESULT_MESSAGE =
	"studio-cli: the jest plugin produced no result. Install or update the jest-roblox Studio plugin.";

const BOOTSTRAP_FILE = "bootstrap.server.luau";
const OUTPUT_FILE = "output.log";

const OPEN_RETRY_INTERVAL_SECONDS = 0.25;

const OPEN_RETRY_LIMIT_SECONDS = 10;

const BOOTSTRAP_SOCKET_LINES = [
	"local socket = nil",
	"local socketOpen = false",
	"local socketClosed = false",
	"local outbox = {}",
	"local function connect(label)",
	"\tlocal openStart = os.clock()",
	"\tlocal opened, client",
	"\twhile true do",
	"\t\topened, client = pcall(function()",
	"\t\t\treturn HttpService:CreateWebStreamClient(Enum.WebStreamClientType.WebSocket, { Url = URL })",
	"\t\tend)",
	`\t\tif opened or os.clock() - openStart >= ${OPEN_RETRY_LIMIT_SECONDS.toString()} then`,
	"\t\t\tbreak",
	"\t\tend",
	`\t\ttask.wait(${OPEN_RETRY_INTERVAL_SECONDS.toString()})`,
	"\tend",
	"\tif not opened then",
	'\t\tprint("studio-cli: failed to open " .. label .. " socket: " .. tostring(client))',
	"\t\treturn false",
	"\tend",
	"\tsocket = client",
	"\tsocketOpen = false",
	"\tsocketClosed = false",
	"\toutbox = {}",
	"\tclient.Opened:Once(function()",
	"\t\tif socket ~= client then",
	"\t\t\treturn",
	"\t\tend",
	"\t\tsocketOpen = true",
	"\t\tfor _, encoded in outbox do",
	"\t\t\tclient:Send(encoded)",
	"\t\tend",
	"\t\toutbox = {}",
	"\tend)",
	"\tclient.Error:Once(function(_statusCode, errorMessage)",
	'\t\tprint("studio-cli: " .. label .. " socket error: " .. tostring(errorMessage))',
	"\t\tif socket == client then",
	"\t\t\tsocketClosed = true",
	"\t\tend",
	"\tend)",
	"\tclient.Closed:Once(function()",
	"\t\tif socket == client then",
	"\t\t\tsocketClosed = true",
	"\t\tend",
	"\tend)",
	"\treturn true",
	"end",
	"local function send(encoded)",
	"\tif socketOpen then",
	"\t\tsocket:Send(encoded)",
	"\telse",
	"\t\ttable.insert(outbox, encoded)",
	"\tend",
	"end",
];

const BOOTSTRAP_SEND_LINES = [
	"if not socketOpen or socketClosed then",
	"\tif socket ~= nil then",
	"\t\tpcall(function()",
	"\t\t\tsocket:Close()",
	"\t\tend)",
	"\tend",
	'\tif not connect("result") then',
	"\t\treturn",
	"\tend",
	"end",
	"send(HttpService:JSONEncode(message))",
	"local start = os.clock()",
	`while not socketClosed and (keepAlive or os.clock() - start < ${SOCKET_LINGER_SECONDS.toString()}) do`,
	"\ttask.wait(0.05)",
	"end",
];

const BOOTSTRAP_SIDE_CHANNEL_LINES = [
	"local sideChannelSet, sideChannelError = pcall(function()",
	`\tServerStorage:SetAttribute("${RUN_SIDE_CHANNEL_ATTRIBUTE}", HttpService:JSONEncode({ payload = payload, requestId = REQUEST_ID, url = URL }))`,
	"end)",
	"if not sideChannelSet then",
	'\tprint("studio-cli: failed to set the run side channel: " .. tostring(sideChannelError))',
	"end",
];

const BOOTSTRAP_STARTED_LINES = [
	'if connect("start") then',
	`\tsend(HttpService:JSONEncode({ type = "${STUDIO_FRAME.started}", requestId = REQUEST_ID }))`,
	"end",
];

export interface RunPlace {
	placeFile: string;
	workDirectory: string;
}

interface StudioArgsOptions extends Except<RunPayloadRequest, "runtimeStubs">, RunPlace {
	fileSystem: FileSystem;
	pluginKey: string | undefined;
	port: number;
	requestId: string;
}

export function studioBootstrapFile(workDirectory: string): string {
	return normalizeWindowsPath(path.join(workDirectory, BOOTSTRAP_FILE));
}

export function studioOutputFile(workDirectory: string): string {
	return path.join(workDirectory, OUTPUT_FILE);
}

export function studioRunArgs({
	outputFile,
	placeFile,
	runScriptFile,
}: {
	readonly outputFile: string;
	readonly placeFile: string;
	readonly runScriptFile: string;
}): Array<string> {
	return [
		"--task",
		"RunScript",
		"--localPlaceFile",
		normalizeWindowsPath(placeFile),
		"--runScriptFile",
		runScriptFile,
		"--outputFile",
		normalizeWindowsPath(outputFile),
		"--quitAfterExecution",
	];
}

export function buildStudioArgs({
	bail,
	fileSystem,
	jobs,
	placeFile,
	pluginKey,
	port,
	requestId,
	runBudgetMs,
	vmParallel,
	workDirectory,
	workspace,
}: StudioArgsOptions): Array<string> {
	const bootstrapFile = studioBootstrapFile(workDirectory);
	const outputFile = studioOutputFile(workDirectory);
	fileSystem.writeFileSync(
		bootstrapFile,
		buildBootstrap({
			payload: buildStudioCliPayload(
				{ bail, jobs, runBudgetMs, runtimeStubs: false, vmParallel, workspace },
				pluginKey,
			),
			port,
			requestId,
		}),
	);

	return studioRunArgs({ outputFile, placeFile, runScriptFile: bootstrapFile });
}

function buildStudioCliPayload(
	request: RunPayloadRequest,
	pluginKey: string | undefined,
): StudioCliPayload {
	return {
		...(pluginKey === undefined ? {} : { pluginKey }),
		protocolVersion: STUDIO_PROTOCOL_VERSION,
		test: true,
		...buildRunPayload(request),
	};
}

function bootstrapRunLines({
	payload,
	port,
	requestId,
}: {
	readonly payload: StudioCliPayload;
	readonly port: number;
	readonly requestId: string;
}): Array<string> {
	return [
		'local HttpService = game:GetService("HttpService")',
		'local ServerStorage = game:GetService("ServerStorage")',
		'local StudioTestService = game:GetService("StudioTestService")',
		`local payload = HttpService:JSONDecode(${luauLongString(JSON.stringify(payload))})`,
		`local URL = "ws://localhost:${port.toString()}"`,
		`local REQUEST_ID = ${luauLongString(requestId)}`,
		...BOOTSTRAP_SIDE_CHANNEL_LINES,
		...BOOTSTRAP_SOCKET_LINES,
		...BOOTSTRAP_STARTED_LINES,
		"local ok, result = pcall(function()",
		"\treturn StudioTestService:ExecuteRunModeAsync(payload)",
		"end)",
		"local message",
		"local keepAlive = false",
		"if not ok then",
		`\tmessage = { type = "${STUDIO_FRAME.results}", requestId = REQUEST_ID, gameOutput = "[]", jestOutput = HttpService:JSONEncode(${luauRunFailure("tostring(result)")}) }`,
		"elseif result == nil then",
		"\t-- Remove this keep-alive branch once Roblox fixes",
		"\t-- https://devforum.roblox.com/t/executerunmodeasync-returns-nil-when-called-from-task-runscript-before-the-place-reaches-placeidle/4921336",
		`\tmessage = { type = "${STUDIO_FRAME.nilReturn}", requestId = REQUEST_ID }`,
		"\tkeepAlive = true",
		'elseif typeof(result) ~= "table" or result.jestOutput == nil then',
		`\tmessage = { type = "${STUDIO_FRAME.results}", requestId = REQUEST_ID, gameOutput = "[]", jestOutput = ${luauLongString(encodeRunFailure(NO_RESULT_MESSAGE))} }`,
		"else",
		`\tmessage = { type = "${STUDIO_FRAME.results}", requestId = REQUEST_ID, protocolVersion = result.protocolVersion, pluginVersion = result.pluginVersion, gameOutput = result.gameOutput or "[]", jestOutput = result.jestOutput }`,
		"end",
	];
}

function buildBootstrap({
	payload,
	port,
	requestId,
}: {
	readonly payload: StudioCliPayload;
	readonly port: number;
	readonly requestId: string;
}): string {
	return [...bootstrapRunLines({ payload, port, requestId }), ...BOOTSTRAP_SEND_LINES, ""].join(
		"\n",
	);
}
