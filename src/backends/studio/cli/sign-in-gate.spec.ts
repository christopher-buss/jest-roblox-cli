import { fromAny } from "@total-typescript/shoehorn";

import { EventEmitter } from "node:events";
import type { ListenOptions, Server } from "node:net";
import nodeProcess from "node:process";
import { assert, describe, it, type TestContext, vi } from "vitest";

import { acquireSignInGateAsync } from "./sign-in-gate.ts";

class GateServer extends EventEmitter {
	private readonly failure: Error | undefined;

	public listening = false;
	public readonly close = vi.fn<() => void>(() => {
		this.listening = false;
	});
	public readonly listen = vi.fn<(options: ListenOptions, ready: () => void) => void>(
		(_options, ready) => {
			if (this.failure !== undefined) {
				this.emit("error", this.failure);
				return;
			}

			this.listening = true;
			ready();
		},
	);
	public readonly unref = vi.fn<() => void>();

	public maxConnections = Infinity;

	constructor(failure?: Error) {
		super();
		this.failure = failure;
	}
}

function useFakeTimers(onTestFinished: TestContext["onTestFinished"]) {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
	const stderr = vi.spyOn(nodeProcess.stderr, "write").mockReturnValue(true);
	onTestFinished(() => {
		stderr.mockRestore();
		vi.useRealTimers();
	});
	return stderr;
}

function occupied(): Server {
	return fromAny(new GateServer(Object.assign(new Error("in use"), { code: "EADDRINUSE" })));
}

describe(acquireSignInGateAsync, () => {
	it("should reserve one loopback port without accepting connections and release it once", async ({
		expect,
	}) => {
		expect.assertions(6);

		const server = new GateServer();
		const createGateServer = vi.fn<() => Server>().mockReturnValue(fromAny(server));
		const release = await acquireSignInGateAsync({ createGateServer, maxWaitMs: 500 });
		assert(!(release instanceof Error));

		expect(createGateServer).toHaveBeenCalledOnce();
		expect(server.listen).toHaveBeenCalledExactlyOnceWith(
			{ exclusive: true, host: "127.0.0.1", port: 31_981 },
			expect.any(Function),
		);
		expect(server.maxConnections).toBe(0);
		expect(server.unref).toHaveBeenCalledOnce();
		expect(server.close).not.toHaveBeenCalled();

		release();
		release();

		expect(server.close).toHaveBeenCalledOnce();
	});

	it("should retry only while another launch is signing in", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(5);

		const stderr = useFakeTimers(onTestFinished);
		const server = new GateServer();
		const createGateServer = vi.fn<() => Server>().mockImplementation(occupied);
		const acquired = vi.fn<() => void>();
		const pending = acquireSignInGateAsync({ createGateServer, maxWaitMs: 500 }).then(acquired);
		await vi.advanceTimersByTimeAsync(200);

		expect(acquired).not.toHaveBeenCalled();
		expect(createGateServer).toHaveBeenCalledTimes(3);
		expect(stderr).toHaveBeenCalledExactlyOnceWith(
			"studio-cli: Waiting for another Studio launch to sign in.\n",
		);

		createGateServer.mockReturnValue(fromAny(server));
		await vi.advanceTimersByTimeAsync(100);
		await pending;

		expect(acquired).toHaveBeenCalledOnce();
		expect(server.listening).toBeTrue();
	});

	it("should give the caller's writer the line about the wait", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const stderr = useFakeTimers(onTestFinished);
		const createGateServer = vi.fn<() => Server>().mockImplementation(occupied);
		const writeLine = vi.fn<(line: string) => void>();
		const pending = acquireSignInGateAsync({ createGateServer, maxWaitMs: 200, writeLine });
		await vi.advanceTimersByTimeAsync(200);
		await pending;

		expect(writeLine).toHaveBeenCalledExactlyOnceWith(
			"studio-cli: Waiting for another Studio launch to sign in.",
		);
		expect(stderr).not.toHaveBeenCalled();
	});

	it("should stop waiting on an abort and leave the gate free", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(3);

		useFakeTimers(onTestFinished);
		const createGateServer = vi.fn<() => Server>().mockImplementation(occupied);
		const controller = new AbortController();
		const settled = vi.fn<(result: unknown) => void>();
		void acquireSignInGateAsync({
			createGateServer,
			maxWaitMs: 120_000,
			signal: controller.signal,
		}).then(settled);
		await vi.advanceTimersByTimeAsync(50);
		controller.abort();
		const next = new GateServer();
		createGateServer.mockReturnValue(fromAny(next));
		await vi.advanceTimersByTimeAsync(100);

		expect(settled).toHaveBeenCalledExactlyOnceWith(
			new Error("studio-cli: The wait for the Studio sign-in gate was stopped."),
		);
		expect(next.listen).not.toHaveBeenCalled();
		await expect(
			acquireSignInGateAsync({ createGateServer, maxWaitMs: 100 }),
		).resolves.toBeFunction();
	});

	it("should time out without stealing a later launch's gate", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(3);

		useFakeTimers(onTestFinished);
		const first = new GateServer();
		const second = new GateServer();
		const createGateServer = vi.fn<() => Server>().mockImplementation(occupied);
		createGateServer.mockReturnValueOnce(fromAny(first));
		const releaseFirst = await acquireSignInGateAsync({ createGateServer, maxWaitMs: 250 });
		assert(!(releaseFirst instanceof Error));
		const failure = acquireSignInGateAsync({ createGateServer, maxWaitMs: 250 });
		await vi.advanceTimersByTimeAsync(200);
		releaseFirst();
		createGateServer.mockReturnValueOnce(fromAny(second));
		const releaseSecond = await acquireSignInGateAsync({ createGateServer, maxWaitMs: 250 });
		assert(!(releaseSecond instanceof Error));
		await vi.advanceTimersByTimeAsync(50);

		expect(await failure).toEqual(
			new Error(
				"studio-cli: Timed out after 250ms waiting for the Studio sign-in gate on 127.0.0.1:31981.",
			),
		);
		expect(second.close).not.toHaveBeenCalled();

		releaseSecond();

		expect(second.close).toHaveBeenCalledOnce();
	});

	it("should report an unexpected bind error immediately", async ({ expect }) => {
		expect.assertions(2);

		const error = Object.assign(new Error("denied"), { code: "EACCES" });
		const createGateServer = vi
			.fn<() => Server>()
			.mockReturnValue(fromAny(new GateServer(error)));

		await expect(acquireSignInGateAsync({ createGateServer, maxWaitMs: 500 })).resolves.toBe(
			error,
		);
		expect(createGateServer).toHaveBeenCalledOnce();
	});
});
