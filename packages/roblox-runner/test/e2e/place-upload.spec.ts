import { OcaleRunner } from "@isentinel/roblox-runner";

import { createServer } from "node:http";
import { assert, describe, it, type TestContext } from "vitest";

import { createBinaryPlace } from "#test/helpers/binary-place.ts";

async function makeUploadServerAsync(onTestFinished: TestContext["onTestFinished"]) {
	let requests = 0;
	const server = createServer((_request, response) => {
		requests += 1;
		if (requests === 1) {
			response.destroy();
			return;
		}

		response.writeHead(200, { "content-type": "application/json" });
		response.end(JSON.stringify({ versionNumber: 17 }));
	});
	onTestFinished(async () => {
		server.closeAllConnections();
		await new Promise<void>((resolve, reject) => {
			server.close((error) => {
				if (error === undefined) {
					resolve();
				} else {
					reject(error);
				}
			});
		});
	});
	await new Promise<void>((resolve) => {
		server.listen(0, "127.0.0.1", resolve);
	});
	const address = server.address();
	assert(address !== null && typeof address === "object");
	return { baseUrl: `http://127.0.0.1:${String(address.port)}`, count: () => requests };
}

describe("native place upload transport", () => {
	it("should retry a reset native fetch connection", async ({ expect, onTestFinished }) => {
		expect.assertions(2);

		const server = await makeUploadServerAsync(onTestFinished);
		const runner = new OcaleRunner(
			{ apiKey: "test-key", placeId: "456", universeId: "123" },
			{ baseUrl: server.baseUrl, readFile: createBinaryPlace, sleep: async () => {} },
		);
		const result = await runner.uploadPlaceAsync({ placeFilePath: "test.rbxl" });

		expect(result.versionNumber).toBe(17);
		expect(server.count()).toBe(2);
	});
});
