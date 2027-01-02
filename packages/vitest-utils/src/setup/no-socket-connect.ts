import net from "node:net";

/**
 * Replaces `net.Socket.prototype.connect` with one that throws, so `net`,
 * `tls`, `http`, `https` and `fetch` cannot open a socket.
 */
export function blockSocketConnects(): void {
	Object.defineProperty(net.Socket.prototype, "connect", {
		configurable: true,
		value: () => {
			throw new Error(
				"Tests in this project may not open a socket. Pass a fake adapter or move the test to test/e2e/.",
			);
		},
		writable: true,
	});
}

blockSocketConnects();
