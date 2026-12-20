import { type } from "arktype";
import * as path from "node:path";

import type { HeadlessStudio } from "./headless-studio.ts";
import type { McpClient } from "./mcp-client.ts";

const POLL_INTERVAL_MS = 250;
const READY_MARK = "jest-roblox-ready";

const studioListSchema = type({
	studios: type({
		"id": "string",
		"file?": "string | null",
		"mode?": "string",
		"name?": "string | null",
	}).array(),
});

export interface StudioRegistrationRequest {
	readonly bootWindowMs: number;
	readonly client: McpClient;
	readonly studio: Pick<HeadlessStudio, "fileName" | "logPath" | "startError">;
}

type ListedStudio = (typeof studioListSchema.infer)["studios"][number];

export async function waitForStudioAsync({
	bootWindowMs,
	client,
	studio,
}: StudioRegistrationRequest): Promise<string> {
	const deadline = Date.now() + bootWindowMs;
	let studioId: string | undefined;
	for (;;) {
		studioId ??= await findStudioAsync(client, studio.fileName);
		if (studioId !== undefined && (await answersAsync(client, studioId))) {
			return studioId;
		}

		const failure = startFailure(studio, { bootWindowMs, hasTimedOut: Date.now() >= deadline });
		if (failure !== undefined) {
			throw new Error(
				`Headless Studio for ${studio.fileName} ${failure}. See the Studio log: ${studio.logPath}`,
			);
		}

		await new Promise((resolve) => {
			setTimeout(resolve, POLL_INTERVAL_MS);
		});
	}
}

function startFailure(
	studio: StudioRegistrationRequest["studio"],
	{ bootWindowMs, hasTimedOut }: { bootWindowMs: number; hasTimedOut: boolean },
): string | undefined {
	const error = studio.startError();
	if (error !== undefined) {
		return `failed to start: ${error.message}`;
	}

	return hasTimedOut
		? `did not register with StudioMCP within ${String(bootWindowMs)} ms`
		: undefined;
}

function opensFile({ name, file }: ListedStudio, fileName: string): boolean {
	return name === fileName || (typeof file === "string" && path.basename(file) === fileName);
}

async function findStudioAsync(client: McpClient, fileName: string): Promise<string | undefined> {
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

	return listed.studios.find((studio) => opensFile(studio, fileName) && studio.mode === "Edit")
		?.id;
}

async function answersAsync(client: McpClient, studioId: string): Promise<boolean> {
	try {
		const text = await client.executeLuauAsync({ code: `return "${READY_MARK}"`, studioId });
		return text.includes(READY_MARK);
	} catch {
		return false;
	}
}
