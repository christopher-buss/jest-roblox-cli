import type { HttpClient, HttpRequest } from "@bedrock-rbx/ocale";
import { ApiError, NetworkError } from "@bedrock-rbx/ocale";

import type { OpenCloudConnection } from "./client-options.ts";

const DEFAULT_BASE_URL = "https://apis.roblox.com";

/**
 * Send one request to an Open Cloud endpoint the ocale SDK does not model: the
 * universe-wide `memory-store:flush` and the messaging publish. Both are single
 * calls against a fixed URL, so neither earns a generated client, but both need
 * the SDK's own failure classification or their callers cannot tell a refusal
 * from a dropped connection: non-2xx ⇒ `ApiError` failure, thrown fetch ⇒
 * `NetworkError` failure. An injected transport receives the API key as the
 * request credential.
 *
 * A request carrying no body sends none and declares no content type, so an
 * endpoint that takes no arguments posts nothing rather than an empty JSON
 * document.
 * @param connection - Key, optional transport and optional endpoint override.
 * @param request - The request to send.
 * @returns The classified result.
 */
export async function requestOpenCloudAsync(
	connection: OpenCloudConnection,
	request: HttpRequest,
): ReturnType<HttpClient["request"]> {
	const baseUrl = connection.baseUrl ?? DEFAULT_BASE_URL;
	if (connection.httpClient !== undefined) {
		return connection.httpClient.request(request, {
			baseUrl,
			credential: { apiKey: connection.apiKey, kind: "apiKey" },
		});
	}

	try {
		const response = await fetch(
			`${baseUrl}${request.url}`,
			toRequestInit(request, connection.apiKey),
		);
		return await classifyResponseAsync(response);
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		return {
			err: new NetworkError(message, { cause: err }),
			success: false,
		};
	}
}

async function classifyResponseAsync(
	response: Response,
): Promise<Awaited<ReturnType<HttpClient["request"]>>> {
	if (!response.ok) {
		const body = await response.text();
		return {
			err: new ApiError(`HTTP ${response.status}: ${body}`, {
				statusCode: response.status,
			}),
			success: false,
		};
	}

	return {
		data: { body: undefined, headers: {}, status: response.status },
		success: true,
	};
}

function toRequestInit(request: Parameters<HttpClient["request"]>[0], apiKey: string): RequestInit {
	if (request.body === undefined) {
		return { headers: { "x-api-key": apiKey }, method: request.method };
	}

	return {
		body: JSON.stringify(request.body),
		headers: { "content-type": "application/json", "x-api-key": apiKey },
		method: request.method,
	};
}
