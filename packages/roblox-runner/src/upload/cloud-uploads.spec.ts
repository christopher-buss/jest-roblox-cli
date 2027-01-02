import type { AdmissionWaitEvent, SleepFunc } from "@bedrock-rbx/ocale";
import {
	ApiError,
	NetworkError,
	RateLimitError,
	RequestAbortedError,
	RetryDelayExceededError,
} from "@bedrock-rbx/ocale";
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
		sleep?: SleepFunc;
	} = {},
) {
	const http = createFakeHttpClient();
	const options = {
		credential: { apiKey: "key", kind: "apiKey" } as const,
		httpClient: http,
		maxRetries: overrides.maxRetries ?? 0,
		sleep: overrides.sleep ?? createFakeSleep(),
	};
	const uploads = new CloudUploads({
		credentials: { apiKey: "key", placeId: "456", universeId: "123" },
		places: new PlacesClient(options),
		readFile: overrides.readFile ?? (() => buffer.Buffer.from('<roblox version="4"></roblox>')),
	});
	return { http, uploads };
}

describe("cloud-uploads", () => {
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
		it("should retain an inherited deadline before the upload attempts a request", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const clock = vi.spyOn(Date, "now").mockReturnValue(2000);
			onTestFinished(() => {
				clock.mockRestore();
			});
			const { http, uploads } = makeUploads();
			const options = { placeFilePath: "place.rbxlx" };
			Object.setPrototypeOf(options, { deadlineMs: 1000 });

			await expect(uploads.uploadPlaceAsync(options)).rejects.toThrow(
				/ \(deadlineMs=1000\)$/,
			);
			expect(http.requests).toHaveLength(0);
		});

		it("should retain the guided retry delay and request deadline in the upload error", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
			onTestFinished(() => {
				clock.mockRestore();
			});
			const { http, uploads } = makeUploads();
			http.mockError(
				new RateLimitError("Rate limited", { retryAfterSeconds: 42, statusCode: 429 }),
			);
			http.mockResponse({ body: { versionNumber: 1 }, status: 200 });

			const upload = uploads.uploadPlaceAsync({
				deadlineMs: 2000,
				placeFilePath: "place.rbxlx",
			});

			await expect(upload).rejects.toThrow(
				/place\.rbxlx: .*retryAfterMs=42000.*deadlineMs=2000/,
			);
			await expect(upload).rejects.toHaveProperty(
				"cause",
				expect.any(RetryDelayExceededError),
			);
		});

		it("should abort a publication during a guided retry wait", async ({ expect }) => {
			expect.assertions(1);

			const controller = new AbortController();
			const waitStarted = Promise.withResolvers<void>();
			const wait = Promise.withResolvers<void>();
			const { http, uploads } = makeUploads({
				sleep: async () => {
					waitStarted.resolve();
					return wait.promise;
				},
			});
			http.mockError(
				new RateLimitError("Rate limited", { retryAfterSeconds: 42, statusCode: 429 }),
			);
			http.mockResponse({ body: { versionNumber: 1 }, status: 200 });

			const upload = uploads.uploadPlaceAsync({
				placeFilePath: "place.rbxlx",
				publish: true,
				signal: controller.signal,
			});
			await waitStarted.promise;
			controller.abort();

			await expect(upload).rejects.toHaveProperty("cause", expect.any(RequestAbortedError));
		});

		it("should report each guided retry wait without spending retries", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			let now = 1000;
			const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
			onTestFinished(() => {
				clock.mockRestore();
			});
			const { http, uploads } = makeUploads({
				sleep: async (milliseconds) => {
					now += milliseconds;
				},
			});
			http.mockError(
				new RateLimitError("Rate limited", { retryAfterSeconds: 42, statusCode: 429 }),
			);
			http.mockError(
				new RateLimitError("Rate limited", { retryAfterSeconds: 46, statusCode: 429 }),
			);
			http.mockResponse({ body: { versionNumber: 1 }, status: 200 });
			const events: Array<AdmissionWaitEvent> = [];

			await expect(
				uploads.uploadPlaceAsync({
					onAdmissionWait: (event) => {
						events.push(event);
					},
					placeFilePath: "place.rbxlx",
				}),
			).resolves.toMatchObject({ versionNumber: 1 });
			expect(events.filter((event) => event.phase === "started")).toStrictEqual([
				{ durationMs: 42_000, phase: "started", reason: "retry-delay" },
				{ durationMs: 46_000, phase: "started", reason: "retry-delay" },
			]);
		});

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
				const options = { maxRetries: 0, placeFilePath: "place.rbxlx", publish };

				await expect(uploads.uploadPlaceAsync(options)).resolves.toMatchObject({
					versionNumber: 10,
				});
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

				expect(upload.mock.calls).toStrictEqual([
					[expect.anything(), { retryableStatuses: [429, 500, 502, 503, 504] }],
				]);
			},
		);
	});
});
