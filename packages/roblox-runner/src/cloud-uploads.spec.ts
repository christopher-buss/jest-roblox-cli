import { ApiError, NetworkError } from "@bedrock-rbx/ocale";
import { PlacesClient } from "@bedrock-rbx/ocale/places";
import { createFakeHttpClient, createFakeSleep } from "@bedrock-rbx/ocale/testing";

import buffer from "node:buffer";
import path from "node:path";
import { describe, it, vi } from "vitest";

import { CloudUploads } from "./cloud-uploads.ts";

function makeUploads(
	overrides: {
		maxRetries?: number;
		readFile?: (filePath: string) => buffer.Buffer;
	} = {},
) {
	const http = createFakeHttpClient();
	const options = {
		credential: { apiKey: "key", kind: "apiKey" } as const,
		httpClient: http,
		maxRetries: overrides.maxRetries ?? 0,
		sleep: createFakeSleep(),
	};
	const uploads = new CloudUploads({
		credentials: { apiKey: "key", placeId: "456", universeId: "123" },
		places: new PlacesClient(options),
		readFile: () => buffer.Buffer.from('<roblox version="4"></roblox>'),
		...overrides,
	});
	return { http, uploads };
}

describe(CloudUploads, () => {
	it.for([
		{ kind: "Saved", publish: false },
		{ kind: "Published", publish: true },
	])(
		"should retain place version and upload duration: %j",
		async ({ kind, publish }, { expect }) => {
			expect.assertions(2);

			const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
			const { http, uploads } = makeUploads({
				readFile: () => {
					clock.mockReturnValue(1543);
					return buffer.Buffer.from('<roblox version="4"></roblox>');
				},
			});
			http.mockResponse({ body: { versionNumber: 9 }, status: 200 });

			await expect(
				uploads.uploadPlaceAsync({ placeFilePath: "place.rbxlx", publish }),
			).resolves.toStrictEqual({ uploadMs: 543, versionNumber: 9 });
			expect(http.requests[0]!.request.url).toContain(`versionType=${kind}`);
		},
	);

	it("should identify the place file and SDK cause on upload failure", async ({ expect }) => {
		expect.assertions(1);

		const { http, uploads } = makeUploads();
		http.mockApiError({ message: "invalid key", statusCode: 401 });

		await expect(
			uploads.uploadPlaceAsync({ placeFilePath: "nested/place.rbxlx" }),
		).rejects.toMatchObject({
			cause: { message: "invalid key" },
			message: expect.stringContaining(
				`Failed to upload place ${path.resolve("nested/place.rbxlx")}: invalid key`,
			),
		});
	});

	it("should send an XML place file as XML", async ({ expect }) => {
		expect.assertions(1);

		const { http, uploads } = makeUploads();
		http.mockResponse({ body: { versionNumber: 1 }, status: 200 });
		await uploads.uploadPlaceAsync({ placeFilePath: "place.rbxlx" });

		expect(http.requests[0]!.request.headers!["content-type"]).toMatch(/xml/i);
	});

	it("should upload again when the same bytes are uploaded twice", async ({ expect }) => {
		expect.assertions(1);

		const { http, uploads } = makeUploads();
		http.mockResponse({ body: { versionNumber: 1 }, status: 200 });
		http.mockResponse({ body: { versionNumber: 2 }, status: 200 });
		await uploads.uploadPlaceAsync({ placeFilePath: "place.rbxlx" });
		await uploads.uploadPlaceAsync({ placeFilePath: "place.rbxlx" });

		expect(http.requests).toHaveLength(2);
	});
});

describe("place upload retries", () => {
	it.for([
		{ publish: false, statusCode: 502 },
		{ publish: true, statusCode: 503 },
	])(
		"should retry a rejected upload on a transient $statusCode: publish=$publish",
		async ({ publish, statusCode }, { expect }) => {
			expect.assertions(2);

			const { http, uploads } = makeUploads({ maxRetries: 1 });
			http.mockApiError({ message: "unavailable", statusCode });
			http.mockResponse({ body: { versionNumber: 10 }, status: 200 });

			await expect(
				uploads.uploadPlaceAsync({ placeFilePath: "place.rbxlx", publish }),
			).resolves.toMatchObject({ versionNumber: 10 });
			expect(http.requests).toHaveLength(2);
		},
	);

	it.for<{ error: ApiError | NetworkError; kind: string }>([
		{
			error: new ApiError("HTTP 400", {
				gatewaySummary: "The requested URL could not be retrieved",
				statusCode: 400,
			}),
			kind: "gateway rejection",
		},
		{
			error: new NetworkError("read ECONNRESET", {
				cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }),
			}),
			kind: "connection reset",
		},
	])("should retry a place save after a $kind", async ({ error }, { expect }) => {
		expect.assertions(2);

		const { http, uploads } = makeUploads({ maxRetries: 1 });
		http.mockError(error);
		http.mockResponse({ body: { versionNumber: 6 }, status: 200 });

		await expect(
			uploads.uploadPlaceAsync({ placeFilePath: "place.rbxlx" }),
		).resolves.toMatchObject({ versionNumber: 6 });
		expect(http.requests).toHaveLength(2);
	});

	it.for([
		{ method: "save", publish: false },
		{ method: "publish", publish: true },
	] as const)(
		"should leave ocale's default transport retry codes on $method",
		async ({ method, publish }, { expect }) => {
			expect.assertions(1);

			const upload = vi.spyOn(PlacesClient.prototype, method);
			const { http, uploads } = makeUploads();
			http.mockResponse({ body: { versionNumber: 3 }, status: 200 });

			await uploads.uploadPlaceAsync({ placeFilePath: "place.rbxlx", publish });

			expect(upload).toHaveBeenCalledWith(expect.anything(), {
				retryableStatuses: [429, 500, 502, 503, 504],
			});
		},
	);
});
