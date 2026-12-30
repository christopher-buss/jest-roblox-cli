import { once } from "node:events";
import { assert, it as baseIt, describe } from "vitest";

import { nodeWebSocketServerFactory } from "./web-socket-server-factory.ts";

const it = baseIt.extend("server", { scope: "file" }, async () => {
	const server = nodeWebSocketServerFactory({ host: "127.0.0.1", port: 0 });
	await once(server, "listening");
	return server;
});

describe(nodeWebSocketServerFactory, () => {
	it("should open a real server on the loopback address", ({
		expect,
		onTestFinished,
		server,
	}) => {
		expect.assertions(1);

		onTestFinished(() => {
			server.close();
		});

		const address = server.address();

		assert(address !== null && typeof address === "object", "expected a bound address");

		expect(address.port).toBeGreaterThan(0);
	});
});
