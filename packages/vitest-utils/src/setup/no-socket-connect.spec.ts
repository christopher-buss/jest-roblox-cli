import http from "node:http";
import net from "node:net";
import { describe, it } from "vitest";

import { blockSocketConnects } from "./no-socket-connect.ts";

const MESSAGE =
	"Tests in this project may not open a socket. Pass a fake adapter or move the test to test/e2e/.";

describe(blockSocketConnects, () => {
	it("should make net.connect throw", ({ expect }) => {
		expect.assertions(1);

		blockSocketConnects();

		expect(() => net.connect(8080, "127.0.0.1")).toThrow(MESSAGE);
	});

	it("should make an http request throw", ({ expect }) => {
		expect.assertions(1);

		blockSocketConnects();

		expect(() => http.get("http://127.0.0.1:8080/")).toThrow(MESSAGE);
	});

	it("should make fetch reject with the guard error as its cause", async ({ expect }) => {
		expect.assertions(1);

		blockSocketConnects();

		await expect(fetch("http://127.0.0.1:8080/")).rejects.toHaveProperty(
			"cause.message",
			expect.stringContaining(MESSAGE),
		);
	});
});
