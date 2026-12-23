import { createServer, type Server } from "node:net";
import process from "node:process";

const GATE_ADDRESS = { exclusive: true, host: "127.0.0.1", port: 31_981 };
const POLL_INTERVAL_MS = 100;

/** Lets the next Studio launch sign in. */
export type ReleaseSignInGate = () => void;

/** How to wait for the sign-in gate. */
interface SignInGateOptions {
	/**
	 * Creates the server that holds the gate; the default is a Node TCP
	 * server.
	 */
	readonly createGateServer?: () => Server;
	/** The longest wait for another launch to release the gate. */
	readonly maxWaitMs: number;
	/** Stops the wait for another launch. */
	readonly signal?: AbortSignal;
	/** Prints the line about the wait; stderr by default. */
	readonly writeLine?: (line: string) => void;
}

/**
 * Wait for the gate that lets one Studio launch sign in at a time.
 * @param options - The wait limit and the gate server.
 * @returns The function that releases the gate, or the error that stopped the wait.
 */
export async function acquireSignInGateAsync({
	createGateServer = createServer,
	maxWaitMs,
	signal,
	writeLine = (line) => {
		process.stderr.write(`${line}\n`);
	},
}: SignInGateOptions): Promise<Error | ReleaseSignInGate> {
	const deadline = performance.now() + maxWaitMs;
	let isWaiting = false;
	// https://devforum.roblox.com/t/opening-multiple-studio-windows-at-the-same-time-logs-you-out/4929968
	for (;;) {
		const server = createGateServer();
		const error = await bindGateAsync(server);
		if (error === undefined) {
			return releaseFor(server);
		}

		if (error.code !== "EADDRINUSE") {
			return error;
		}

		const remaining = deadline - performance.now();
		if (remaining <= 0) {
			return new Error(
				`studio-cli: Timed out after ${maxWaitMs.toString()}ms waiting for the Studio sign-in gate on ${GATE_ADDRESS.host}:${GATE_ADDRESS.port.toString()}.`,
			);
		}

		if (!isWaiting) {
			writeLine("studio-cli: Waiting for another Studio launch to sign in.");
			isWaiting = true;
		}

		await new Promise((resolve) => {
			setTimeout(resolve, Math.min(POLL_INTERVAL_MS, remaining));
		});
		if (signal?.aborted === true) {
			return new Error("studio-cli: The wait for the Studio sign-in gate was stopped.");
		}
	}
}

function releaseFor(server: Server): ReleaseSignInGate {
	server.unref();
	return () => {
		if (server.listening) {
			server.close();
		}
	};
}

async function bindGateAsync(server: Server): Promise<NodeJS.ErrnoException | undefined> {
	return new Promise((resolve) => {
		server.maxConnections = 0;
		server.once("error", resolve);
		server.listen(GATE_ADDRESS, () => {
			resolve(undefined);
		});
	});
}
