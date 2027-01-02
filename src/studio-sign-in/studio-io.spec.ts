import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import * as path from "node:path";
import { assert, describe, it, vi } from "vitest";

import type { StudioCliLaunchRequest, StudioCliProcess } from "../backends/studio/cli/cli-types.ts";
import type { ChildProcessRunner } from "../process/child-process.ts";
import { studioSignInIo, type StudioSignInMachine } from "./studio-io.ts";

const STATE = path.resolve("/state");
const LOGS = path.resolve("/logs");
const STUDIO_LOG = path.join(LOGS, "0.1_Studio_a_last.log");

function machine() {
	const memory = createMemoryFileSystem({
		[path.join(LOGS, "other.log")]: "",
		[STUDIO_LOG]: "Authenticated : YES",
	});
	const kill = vi.fn<() => Promise<void>>(async () => {});
	const launches: Array<StudioCliLaunchRequest> = [];
	const childProcess = fromAny<ChildProcessRunner, unknown>({});
	const release = vi.fn<() => void>();
	const options = {
		acquireSignInGateAsync: vi
			.fn<StudioSignInMachine["acquireSignInGateAsync"]>()
			.mockResolvedValue(release),
		childProcess,
		environment: { KEEP: "1" },
		fileSystem: memory.fileSystem,
		launch: (request) => {
			launches.push(request);
			return fromAny<StudioCliProcess, unknown>({ kill });
		},
		logDirectory: LOGS,
		now: () => 42,
		platform: "win32" as NodeJS.Platform,
		sleepAsync: vi.fn<(ms: number) => Promise<void>>(async () => {}),
		stateDirectory: STATE,
		studioPath: "C:/Roblox/RobloxStudioBeta.exe",
	} satisfies StudioSignInMachine;
	return { childProcess, io: studioSignInIo(options), kill, launches, options, release };
}

describe(studioSignInIo, () => {
	it("should start a plain hidden Studio and kill it on close", async ({ expect }) => {
		expect.assertions(2);

		const { childProcess, io, kill, launches, options } = machine();
		await io.launchStudio()[Symbol.asyncDispose]();

		expect(launches).toStrictEqual([
			{
				args: [],
				childProcess,
				environment: { KEEP: "1" },
				fileSystem: options.fileSystem,
				headed: false,
				hiddenDesktop: true,
				outputFile: path.join(STATE, "sign-in.log"),
				placeFile: path.join(STATE, "sign-in.rbxl"),
				platform: "win32",
				runScriptFile: path.join(STATE, "sign-in.luau"),
				studioPath: "C:/Roblox/RobloxStudioBeta.exe",
			},
		]);
		expect(kill).toHaveBeenCalledOnce();
	});

	it("should list and read the Studio logs", ({ expect }) => {
		expect.assertions(3);

		const { io } = machine();

		expect(io.listLogs()).toStrictEqual([STUDIO_LOG]);
		expect(io.readText(STUDIO_LOG)).toBe("Authenticated : YES");
		expect(io.readText(path.join(LOGS, "gone.log"))).toBe("");
	});

	it("should pass the gate wait, the clock and the sleep through", async ({ expect }) => {
		expect.assertions(4);

		const { io, options, release } = machine();
		const { signal } = new AbortController();
		const gate = await io.acquireGateAsync(5000, signal);
		assert(!(gate instanceof Error));
		gate[Symbol.dispose]();

		expect(release).toHaveBeenCalledOnce();
		expect(options.acquireSignInGateAsync).toHaveBeenCalledExactlyOnceWith({
			maxWaitMs: 5000,
			signal,
		});
		expect(io.now()).toBe(42);
		expect(io.sleepAsync).toBe(options.sleepAsync);
	});

	it("should pass a gate error through", async ({ expect }) => {
		expect.assertions(1);

		const { io, options } = machine();
		const busy = new Error("gate busy");
		vi.mocked(options.acquireSignInGateAsync).mockResolvedValueOnce(busy);
		const controller = new AbortController();

		await expect(io.acquireGateAsync(5000, controller.signal)).resolves.toBe(busy);
	});
});
