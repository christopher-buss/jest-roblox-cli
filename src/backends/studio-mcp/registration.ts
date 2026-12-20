import { type } from "arktype";
import * as path from "node:path";

import { type HeadlessStudio, studioError } from "./headless-studio.ts";
import type { McpClient } from "./mcp-client.ts";

const POLL_INTERVAL_MS = 250;
const READY_MARK = "jest-roblox-ready";
const MINIMUM_BUILD = "0.752.400.7521754";
const REQUIREMENTS =
	`Headless Studio needs a Studio build ${MINIMUM_BUILD} or later from the Headless Studio ` +
	"channel, an account enrolled in the Headless Studio Early Access program, and Studio " +
	"signed in as the same user.";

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
	readonly signal: AbortSignal;
	readonly studio: Pick<HeadlessStudio, "fileName" | "logPath" | "stopReason">;
}

type ListedStudio = (typeof studioListSchema.infer)["studios"][number];

export async function waitForStudioAsync({
	bootWindowMs,
	client,
	signal,
	studio,
}: StudioRegistrationRequest): Promise<string> {
	const deadline = Date.now() + bootWindowMs;
	let listed: ListedStudio | undefined;
	for (;;) {
		signal.throwIfAborted();
		listed ??= await findStudioAsync(client, studio.fileName);
		signal.throwIfAborted();
		if (listed !== undefined && listed.headless !== true) {
			throw startError(
				studio,
				"is not listed as headless: this Studio build ignores --headless",
			);
		}

		if (listed !== undefined && (await answersAsync(client, listed.id))) {
			return listed.id;
		}

		const stopReason = studio.stopReason();
		if (stopReason !== undefined) {
			throw startError(studio, `${stopReason} before it registered with StudioMCP`);
		}

		if (Date.now() >= deadline) {
			throw startError(
				studio,
				`did not register with StudioMCP within the ${String(bootWindowMs)} ms boot window`,
			);
		}

		await pauseAsync(signal);
	}
}

function startError(studio: StudioRegistrationRequest["studio"], failure: string): Error {
	return studioError(studio, `${failure}. ${REQUIREMENTS}`);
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
