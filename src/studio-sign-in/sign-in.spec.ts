import { describe, it, vi } from "vitest";

import { type SignInEvent, type SignInIo, signInStudioAsync } from "./sign-in.ts";

const START = Date.UTC(2026, 11, 12, 10, 0);
const TIMING = { capMs: 600_000, pollMs: 1000, startMs: 10_000 };
const OLD_LOG = "old_Studio_1_last.log";
const NEW_LOG = "new_Studio_2_last.log";

function codeLine(expiresAt: number, code = "42V7DB"): string {
	const expiry = new Date(expiresAt);
	const body = {
		code,
		expirationTime: expiry.toISOString(),
		privateKey: "secret",
		status: "Created",
	};
	return `[FLog::QuickSignInUtil] QR Create returned error, but parsing as success: status=200 body=${JSON.stringify(body)}`;
}

function fakeStudio(logTexts: ReadonlyArray<string>, overrides: Partial<SignInIo> = {}) {
	let time = START;
	let polls = 0;
	const events: Array<SignInEvent> = [];
	const order: Array<string> = [];
	const closeAsync = vi.fn<() => Promise<void>>(async () => {
		order.push("close");
	});
	const release = vi.fn<() => void>(() => {
		order.push("release");
	});
	const controller = new AbortController();
	const io = {
		acquireGateAsync: vi.fn<SignInIo["acquireGateAsync"]>(async () => {
			return { [Symbol.dispose]: release };
		}),
		launchStudio: vi.fn<SignInIo["launchStudio"]>(() => {
			return { [Symbol.asyncDispose]: closeAsync };
		}),
		listLogs: () => (polls === 0 ? [OLD_LOG] : [OLD_LOG, NEW_LOG]),
		now: () => time,
		readText: (file) => {
			return file === OLD_LOG
				? "Authenticated : YES"
				: (logTexts[Math.min(polls, logTexts.length) - 1] ?? "");
		},
		sleepAsync: async (ms) => {
			time += ms;
			polls++;
		},
		...overrides,
	} satisfies SignInIo;
	async function runAsync(timing = TIMING) {
		return signInStudioAsync({
			io,
			onEvent: (event) => {
				events.push(event);
			},
			signal: controller.signal,
			timing,
		});
	}

	function advance(ms: number): void {
		time += ms;
	}

	return { advance, closeAsync, controller, events, io, order, release, runAsync };
}

describe(signInStudioAsync, () => {
	it("should report a signed-in Studio, close it, then free the gate", async ({ expect }) => {
		expect.assertions(4);

		const studio = fakeStudio(["Authenticated : NO", "Authenticated : YES"]);

		await expect(studio.runAsync()).resolves.toStrictEqual({ type: "signed-in" });
		expect(studio.events).toStrictEqual([{ type: "signed-in" }]);
		expect(studio.order).toStrictEqual(["close", "release"]);
		expect(studio.io.acquireGateAsync).toHaveBeenCalledExactlyOnceWith(
			10_000,
			studio.controller.signal,
		);
	});

	it("should read each new log as its own lines", async ({ expect }) => {
		expect.assertions(1);

		const studio = fakeStudio([], {
			listLogs: vi
				.fn<SignInIo["listLogs"]>()
				.mockReturnValueOnce([])
				.mockReturnValue(["a.log", "b.log"]),
			readText: vi
				.fn<SignInIo["readText"]>()
				.mockReturnValueOnce("Studio started")
				.mockReturnValueOnce("Authenticated : YES"),
		});

		await expect(studio.runAsync()).resolves.toStrictEqual({ type: "signed-in" });
	});

	it("should report the code once and succeed when the owner approves it", async ({ expect }) => {
		expect.assertions(2);

		const code = codeLine(START + 60_000);
		const studio = fakeStudio([code, code, `${code}\nAuthenticated : YES`]);

		await expect(studio.runAsync()).resolves.toStrictEqual({ type: "signed-in" });
		expect(studio.events).toStrictEqual([
			{ code: "42V7DB", expiresAt: START + 60_000, type: "sign-in-code" },
			{ type: "signed-in" },
		]);
	});

	it("should report a new code when Studio replaces the first", async ({ expect }) => {
		expect.assertions(1);

		const studio = fakeStudio([codeLine(START + 2000), codeLine(START + 3000, "NEXT01")]);
		await studio.runAsync();

		expect(studio.events).toStrictEqual([
			{ code: "42V7DB", expiresAt: START + 2000, type: "sign-in-code" },
			{ code: "NEXT01", expiresAt: START + 3000, type: "sign-in-code" },
			{ type: "expired" },
		]);
	});

	it("should wait past the start limit until the code expires, then fail", async ({ expect }) => {
		expect.assertions(2);

		const studio = fakeStudio([codeLine(START + 30_000)]);

		await expect(studio.runAsync()).resolves.toStrictEqual({ type: "expired" });
		expect(studio.io.now()).toBe(START + 30_000);
	});

	it("should time out when the log shows nothing in time", async ({ expect }) => {
		expect.assertions(3);

		const studio = fakeStudio([]);

		await expect(studio.runAsync()).resolves.toStrictEqual({ type: "timed-out" });
		expect(studio.io.now()).toBe(START + 10_000);
		expect(studio.closeAsync).toHaveBeenCalledOnce();
	});

	it("should stop at the cap while a code is still valid", async ({ expect }) => {
		expect.assertions(2);

		const studio = fakeStudio([codeLine(START + 60_000)]);

		await expect(studio.runAsync({ ...TIMING, capMs: 5000 })).resolves.toStrictEqual({
			type: "timed-out",
		});
		expect(studio.io.now()).toBe(START + 5000);
	});

	it("should count the wait for the gate against the cap", async ({ expect }) => {
		expect.assertions(3);

		const studio = fakeStudio([codeLine(START + 60_000)], {
			acquireGateAsync: vi.fn<SignInIo["acquireGateAsync"]>(async () => {
				studio.advance(4000);
				return { [Symbol.dispose]: studio.release };
			}),
		});

		await expect(studio.runAsync({ ...TIMING, capMs: 5000 })).resolves.toStrictEqual({
			type: "timed-out",
		});
		expect(studio.io.acquireGateAsync).toHaveBeenCalledExactlyOnceWith(
			5000,
			studio.controller.signal,
		);
		expect(studio.io.launchStudio).toHaveBeenCalledOnce();
	});

	it("should stop without a result once aborted", async ({ expect }) => {
		expect.assertions(3);

		const studio = fakeStudio([], {
			sleepAsync: async () => {
				studio.controller.abort();
			},
		});

		await expect(studio.runAsync()).resolves.toBeUndefined();
		expect(studio.events).toBeEmpty();
		expect(studio.closeAsync).toHaveBeenCalledOnce();
	});

	it("should free the gate without a launch when aborted during the wait", async ({ expect }) => {
		expect.assertions(3);

		const studio = fakeStudio([], {
			acquireGateAsync: async () => {
				studio.controller.abort();
				return { [Symbol.dispose]: studio.release };
			},
		});

		await expect(studio.runAsync()).resolves.toBeUndefined();
		expect(studio.io.launchStudio).not.toHaveBeenCalled();
		expect(studio.release).toHaveBeenCalledOnce();
	});

	it("should end without an error when the abort stops the wait for the gate", async ({
		expect,
	}) => {
		expect.assertions(2);

		const studio = fakeStudio([], {
			acquireGateAsync: async () => {
				studio.controller.abort();
				return new Error("wait stopped");
			},
		});

		await expect(studio.runAsync()).resolves.toBeUndefined();
		expect(studio.io.launchStudio).not.toHaveBeenCalled();
	});

	it("should not launch Studio when the gate stays taken", async ({ expect }) => {
		expect.assertions(2);

		const studio = fakeStudio([], {
			acquireGateAsync: async () => new Error("gate busy"),
		});

		await expect(studio.runAsync()).rejects.toThrow("gate busy");
		expect(studio.io.launchStudio).not.toHaveBeenCalled();
	});

	it("should close Studio and free the gate when reading the logs throws", async ({ expect }) => {
		expect.assertions(2);

		const studio = fakeStudio([], {
			listLogs: vi
				.fn<SignInIo["listLogs"]>()
				.mockReturnValueOnce([])
				.mockThrow(new Error("disk")),
		});

		await expect(studio.runAsync()).rejects.toThrow("disk");
		expect(studio.order).toStrictEqual(["close", "release"]);
	});
});
