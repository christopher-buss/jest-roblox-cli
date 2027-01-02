import { createFakeHttpClient, createFakeSleep } from "@bedrock-rbx/ocale/testing";
import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { OcaleRunner } from "@isentinel/roblox-runner";

import path from "node:path";
import { describe, it } from "vitest";

import { createBinaryPlace } from "#test/helpers/binary-place.ts";

describe("place upload", () => {
	it.for([
		{
			cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }),
			code: "ECONNRESET",
		},
		{
			cause: new TypeError("fetch failed", {
				cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }),
			}),
			code: "UND_ERR_SOCKET",
		},
	])(
		"should retry a binary upload with the same bytes after $code",
		async ({ cause }, { expect }) => {
			expect.assertions(3);

			const { fileSystem } = createMemoryFileSystem();
			const placeFilePath = path.resolve("test.rbxl");
			const bytes = createBinaryPlace();
			fileSystem.mkdirSync(path.dirname(placeFilePath), { recursive: true });
			fileSystem.writeFileSync(placeFilePath, bytes);
			const http = createFakeHttpClient()
				.mockNetworkError({ cause })
				.mockResponse({ body: { versionNumber: 17 }, status: 200 });
			const runner = new OcaleRunner(
				{ apiKey: "test-key", placeId: "456", universeId: "123" },
				{ httpClient: http, readFile: fileSystem.readFileSync, sleep: createFakeSleep() },
			);

			const result = await runner.uploadPlaceAsync({ placeFilePath });

			expect(result.versionNumber).toBe(17);
			expect(http.requests).toHaveLength(2);
			expect(http.requests.map(({ request }) => request.body)).toStrictEqual([
				new Uint8Array(bytes),
				new Uint8Array(bytes),
			]);
		},
	);
});
