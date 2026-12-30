import {
	DEFAULT_STUDIO_PORT,
	NIL_RELAY_WAIT_SECONDS,
	PLUGIN_KEY_MISMATCH,
	PLUGIN_KEY_MODULE,
	PLUGIN_VERSION_MODULE,
	RUN_CLAIM_ATTRIBUTE,
	RUN_SIDE_CHANNEL_ATTRIBUTE,
	RUN_TESTS_ACTION,
	RUNNING_WAIT_SECONDS,
	STUDIO_FRAME,
	STUDIO_PORT_ATTRIBUTE,
	STUDIO_PROTOCOL_VERSION,
	VM_HOST_READY_ATTRIBUTE,
} from "./backends/studio.ts";
import { COVERAGE_GLOBAL } from "./coverage.ts";
import { BATCH_GAME_OUTPUT_SCOPE, ENTRY_KEY_SEPARATOR } from "./envelope.ts";
import { GAME_OUTPUT_FLUSH_PREFIX } from "./game-output.ts";
import { QUEUE_TTL_SECONDS, RESULT_BUDGET_BYTES, RUN_TIMEOUT_MS } from "./limits.ts";
import {
	NESTED_PINNED_CLASSES,
	RUN_CONTEXT_ATTRIBUTE,
	SHARED_POOL_ATTRIBUTE,
	SHARED_POOL_NAME,
	STAGE_KEY,
} from "./payload/staged-place.ts";
import {
	RUNNER_TIMEOUT_FORMAT,
	RunnerAbandon,
	RunnerErrorCode,
	RunnerPhase,
} from "./runner/runner-error.ts";
import { JEST_FEATURE_PROBES, RUNNER_KEYS, TOTAL_PHASE } from "./runner/runner.ts";

interface LuauTable {
	readonly [key: string]: LuauValue;
}

type LuauValue = LuauTable | number | ReadonlyArray<string> | string;

export const LUAU_PROTOCOL_MODULE = "luau/protocol.luau";

const LUAU_NAME = /^[A-Z_a-z]\w*$/;

const LUAU_PROTOCOL = {
	abandons: RunnerAbandon,
	coverage: {
		global: COVERAGE_GLOBAL,
	},
	envelope: {
		batchGameOutputScope: BATCH_GAME_OUTPUT_SCOPE,
		entryKeySeparator: ENTRY_KEY_SEPARATOR,
	},
	errorCodes: RunnerErrorCode,
	gameOutput: {
		flushPrefix: GAME_OUTPUT_FLUSH_PREFIX,
	},
	jestFeatureProbes: JEST_FEATURE_PROBES,
	limits: {
		queueTtlSeconds: QUEUE_TTL_SECONDS,
		resultBudgetBytes: RESULT_BUDGET_BYTES,
		runTimeoutMs: RUN_TIMEOUT_MS,
	},
	phases: RunnerPhase,
	runner: {
		keys: RUNNER_KEYS,
		totalPhase: TOTAL_PHASE,
	},
	stagedPlace: {
		nestedPinnedClasses: NESTED_PINNED_CLASSES,
		runContextAttribute: RUN_CONTEXT_ATTRIBUTE,
		sharedPoolAttribute: SHARED_POOL_ATTRIBUTE,
		sharedPoolName: SHARED_POOL_NAME,
		stageKey: STAGE_KEY,
	},
	studio: {
		defaultPort: DEFAULT_STUDIO_PORT,
		frame: STUDIO_FRAME,
		nilRelayWaitSeconds: NIL_RELAY_WAIT_SECONDS,
		pluginKeyMismatch: PLUGIN_KEY_MISMATCH,
		pluginKeyModule: PLUGIN_KEY_MODULE,
		pluginVersionModule: PLUGIN_VERSION_MODULE,
		portAttribute: STUDIO_PORT_ATTRIBUTE,
		protocolVersion: STUDIO_PROTOCOL_VERSION,
		runClaimAttribute: RUN_CLAIM_ATTRIBUTE,
		runningWaitSeconds: RUNNING_WAIT_SECONDS,
		runTestsAction: RUN_TESTS_ACTION,
		sideChannelAttribute: RUN_SIDE_CHANNEL_ATTRIBUTE,
		vmHostReadyAttribute: VM_HOST_READY_ATTRIBUTE,
	},
	timeoutFormat: RUNNER_TIMEOUT_FORMAT,
} satisfies LuauTable;

export function renderLuauProtocol(): string {
	return [
		"--!strict",
		"-- Generated from src/protocol/ by scripts/write-luau-protocol.run.ts. Do not edit.",
		`return ${renderTable(LUAU_PROTOCOL, "")}`,
		"",
	].join("\n");
}

function renderLines(lines: ReadonlyArray<string>, indent: string): string {
	const inner = `${indent}\t`;
	const body = lines.map((line) => inner + line).join("\n");
	return `{\n${body}\n${indent}}`;
}

function renderValue(value: LuauValue, indent: string): string {
	if (typeof value === "string") {
		return JSON.stringify(value);
	}

	if (typeof value === "number") {
		return String(value);
	}

	if (Array.isArray(value)) {
		return renderLines(
			value.map((item) => `${JSON.stringify(item)},`),
			indent,
		);
	}

	return renderTable(value, indent);
}

function renderKey(key: string): string {
	return LUAU_NAME.test(key) ? key : `[${JSON.stringify(key)}]`;
}

function renderTable(table: LuauTable, indent: string): string {
	const inner = `${indent}\t`;
	return renderLines(
		Object.entries(table).map(([key, item]) => {
			return `${renderKey(key)} = ${renderValue(item, inner)},`;
		}),
		indent,
	);
}
