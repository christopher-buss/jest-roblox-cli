import { type } from "arktype";
import * as path from "node:path";

import { MINIMUM_BUILD } from "./availability.ts";
import { type HeadlessStudio, studioError } from "./headless-studio.ts";
import type { McpClient } from "./mcp-client.ts";

const POLL_INTERVAL_MS = 250;
const READY_MARK = "jest-roblox-ready";
const REQUIREMENTS =
	`Headless Studio needs a Studio build ${MINIMUM_BUILD} or later from the Headless Studio ` +
	"channel, an account enrolled in the Headless Studio Early Access program, and Studio " +
	"signed in as the same user.";
const AUTO_SELECTION_HINT =
	"The auto backend selected studio-mcp. To run on full Studio, use --backend studio-cli, or " +
	'set backend: "studio-cli" in the config.';

const studioListSchema = type({
	studios: type({
		"id": "string",
		"file?": "string | null",
		"headless?": "boolean",
		"mode?": "string",
	}).array(),
});

export interface StudioRegistrationRequest {
	readonly bootWindowMs: number;
	readonly client: McpClient;
	readonly isAutoSelected: boolean;
	readonly signal: AbortSignal;
	readonly studio: Pick<HeadlessStudio, "fileName" | "logPath" | "stopReason">;
}

type ListedStudio = (typeof studioListSchema.infer)["studios"][number];

export async function waitForStudioAsync({
	bootWindowMs,
	client,
	isAutoSelected,
	signal,
	studio,
}: StudioRegistrationRequest): Promise<string> {
	const start = { isAutoSelected, studio };
	const deadline = Date.now() + bootWindowMs;
	let listed: ListedStudio | undefined;
	for (;;) {
		signal.throwIfAborted();
		listed ??= await findStudioAsync(client, studio.fileName);
		signal.throwIfAborted();
		if (listed !== undefined && listed.headless !== true) {
			throw startError(
				start,
				"is not listed as headless: this Studio build ignores --headless",
			);
		}

		if (listed !== undefined && (await answersAsync(client, listed.id))) {
			return listed.id;
		}

		const stopReason = studio.stopReason();
		if (stopReason !== undefined) {
			throw startError(start, `${stopReason} before it registered with StudioMCP`);
		}

		if (Date.now() >= deadline) {
			throw startError(
				start,
				`did not register with StudioMCP within the ${String(bootWindowMs)} ms boot window`,
			);
		}

		await pauseAsync(signal);
	}
}

function startError(
	{ isAutoSelected, studio }: Pick<StudioRegistrationRequest, "isAutoSelected" | "studio">,
	failure: string,
): Error {
	const requirements = isAutoSelected ? `${REQUIREMENTS} ${AUTO_SELECTION_HINT}` : REQUIREMENTS;
	return studioError(studio, `${failure}. ${requirements}`);
}

async function pauseAsync(signal: AbortSignal): Promise<void> {
	await new Promise<void>((resolve) => {
		const timer = setTimeout(done, POLL_INTERVAL_MS);
		function done(): void {
			clearTimeout(timer);
			signal.removeEventListener("abort", done);
			resolve();
		}

		signal.addEventListener("abort", done);
	});
}

function opensFile({ file }: ListedStudio, fileName: string): boolean {
	return typeof file === "string" && path.basename(file) === fileName;
}

async function findStudioAsync(
	client: McpClient,
	fileName: string,
): Promise<ListedStudio | undefined> {
	let listed: ReturnType<typeof studioListSchema>;
	try {
		listed = studioListSchema(
			JSON.parse(await client.callToolAsync("list_roblox_studios", {})),
		);
	} catch {
		return undefined;
	}

	if (listed instanceof type.errors) {
		return undefined;
	}

	return listed.studios.find((studio) => opensFile(studio, fileName) && studio.mode === "Edit");
}

async function answersAsync(client: McpClient, studioId: string): Promise<boolean> {
	try {
		const text = await client.executeLuauAsync({ code: `return "${READY_MARK}"`, studioId });
		return text.includes(READY_MARK);
	} catch {
		return false;
	}
}
