import * as path from "node:path";
import { assert, describe, it, vi } from "vitest";

import {
	CLIENT_SCRIPT,
	fakeHostDependencies,
	HOST_LOGS,
	launchMessage,
	RUN_DIRECTORY,
	STATE_DIRECTORY,
} from "#test/helpers/unit/studio-host.ts";
import type { HostRun, StudioHostDependencies } from "./launch.ts";
import { prepareHostRunAsync, signInOnHostAsync, startHostRun } from "./launch.ts";
import type { LaunchMessage } from "./messages.ts";

function startedRun(dependencies: StudioHostDependencies, request: LaunchMessage): HostRun {
	const run = startHostRun(dependencies, request);
	assert(!(run instanceof Error), "expected a started run");
	return run;
}

describe("launch", () => {
	describe(prepareHostRunAsync, () => {
		it("should report the plugin it installs from the host's state folder", async ({
			expect,
		}) => {
			expect.assertions(2);

			const { dependencies } = fakeHostDependencies();

			await expect(prepareHostRunAsync(dependencies)).resolves.toStrictEqual({
				manualPlugins: ["Old.rbxm"],
				pluginKey: "g2-key",
				type: "prepared",
			});
			expect(dependencies.installPluginAsync).toHaveBeenCalledExactlyOnceWith(
				path.join(STATE_DIRECTORY, "plugin"),
			);
		});

		it("should report no key when no plugin directory exists", async ({ expect }) => {
			expect.assertions(1);

			const { dependencies } = fakeHostDependencies({
				installPluginAsync: vi
					.fn<StudioHostDependencies["installPluginAsync"]>()
					.mockResolvedValue(undefined),
			});

			await expect(prepareHostRunAsync(dependencies)).resolves.toStrictEqual({
				manualPlugins: [],
				type: "prepared",
			});
		});

		it("should install the plugin for one connection at a time", async ({ expect }) => {
			expect.assertions(2);

			const { promise: firstInstall, resolve } = Promise.withResolvers<undefined>();
			const installPluginAsync = vi
				.fn<StudioHostDependencies["installPluginAsync"]>()
				.mockReturnValueOnce(firstInstall)
				.mockResolvedValue(undefined);
			const { dependencies } = fakeHostDependencies({ installPluginAsync });
			const first = prepareHostRunAsync(dependencies);
			const second = prepareHostRunAsync(dependencies);
			await Promise.resolve();

			expect(installPluginAsync).toHaveBeenCalledOnce();

			resolve(undefined);
			await Promise.all([first, second]);

			expect(installPluginAsync).toHaveBeenCalledTimes(2);
		});

		it("should install for the next connection after one fails", async ({ expect }) => {
			expect.assertions(2);

			const installPluginAsync = vi
				.fn<StudioHostDependencies["installPluginAsync"]>()
				.mockRejectedValueOnce(new Error("rojo failed"))
				.mockResolvedValue(undefined);
			const { dependencies } = fakeHostDependencies({ installPluginAsync });
			const first = prepareHostRunAsync(dependencies);
			const second = prepareHostRunAsync(dependencies);

			await expect(first).rejects.toThrow("rojo failed");
			await expect(second).resolves.toStrictEqual({ manualPlugins: [], type: "prepared" });
		});
	});

	describe(signInOnHostAsync, () => {
		it("should give the sign-in gate the line writer of the host", ({ expect }) => {
			expect.assertions(1);

			const acquireSignInGateAsync = vi
				.fn<StudioHostDependencies["acquireSignInGateAsync"]>()
				.mockReturnValue(new Promise(() => {}));
			const { dependencies } = fakeHostDependencies({ acquireSignInGateAsync });
			const controller = new AbortController();
			void signInOnHostAsync(dependencies, { onEvent: () => {}, signal: controller.signal });

			expect(acquireSignInGateAsync).toHaveBeenCalledExactlyOnceWith({
				maxWaitMs: 120_000,
				signal: controller.signal,
				writeLine: dependencies.writeLine,
			});
		});

		it("should not hold up a run's prepare while it waits for the gate", async ({ expect }) => {
			expect.assertions(1);

			const { dependencies } = fakeHostDependencies({
				acquireSignInGateAsync: async () => new Promise(() => {}),
			});
			const controller = new AbortController();
			void signInOnHostAsync(dependencies, { onEvent: () => {}, signal: controller.signal });

			await expect(prepareHostRunAsync(dependencies)).resolves.toMatchObject({
				type: "prepared",
			});
		});
	});

	describe(startHostRun, () => {
		it("should start Studio with fixed args on host copies of the run files", ({ expect }) => {
			expect.assertions(6);

			const { dependencies, launches, volume } = fakeHostDependencies();
			const run = startedRun(dependencies, launchMessage());
			const [request] = launches;
			assert(request !== undefined);

			expect(request.studioPath).toBe("C:/Roblox/RobloxStudioBeta.exe");
			expect(request.hiddenDesktop).toBeTrue();
			expect(request.args).toStrictEqual([
				"--task",
				"RunScript",
				"--localPlaceFile",
				expect.stringMatching(/runs\/run-1\/place\.rbxl$/u),
				"--runScriptFile",
				request.runScriptFile,
				"--outputFile",
				expect.stringMatching(/runs\/run-1\/output\.log$/u),
				"--quitAfterExecution",
			]);
			expect(volume.readFileSync(path.join(RUN_DIRECTORY, "place.rbxl"), "utf8")).toBe(
				"place-bytes",
			);
			expect(volume.readFileSync(request.runScriptFile, "utf8")).toBe("print('run')");

			run.remove();

			expect(volume.existsSync(RUN_DIRECTORY)).toBeFalse();
		});

		it("should give Studio the line writer of the host", ({ expect }) => {
			expect.assertions(1);

			const { dependencies, launches } = fakeHostDependencies();
			startHostRun(dependencies, launchMessage());

			expect(launches[0]!.writeLine).toBe(dependencies.writeLine);
		});

		it("should not hide a headed Studio", ({ expect }) => {
			expect.assertions(1);

			const { dependencies, launches } = fakeHostDependencies();
			startHostRun(dependencies, { ...launchMessage(), headed: true });

			expect(launches[0]!.hiddenDesktop).toBeFalse();
		});

		it("should write an .rbxlx place under its own extension", ({ expect }) => {
			expect.assertions(1);

			const { dependencies, launches } = fakeHostDependencies();
			startHostRun(dependencies, { ...launchMessage(), placeExtension: ".rbxlx" });

			expect(launches[0]!.placeFile).toBe(path.join(RUN_DIRECTORY, "place.rbxlx"));
		});

		it("should touch only its run folder when the label names a remote file", ({ expect }) => {
			expect.assertions(2);

			const { dependencies, launches } = fakeHostDependencies();
			const spies = [
				vi.spyOn(dependencies.fileSystem, "copyFileSync"),
				vi.spyOn(dependencies.fileSystem, "existsSync"),
				vi.spyOn(dependencies.fileSystem, "openSync"),
				vi.spyOn(dependencies.fileSystem, "readFileSync"),
				vi.spyOn(dependencies.fileSystem, "statSync"),
				vi.spyOn(dependencies.fileSystem, "writeFileSync"),
			];
			startedRun(dependencies, {
				...launchMessage(),
				runScriptLabel: String.raw`\\attacker\share\run.luau`,
			});
			const touched = spies.flatMap((spy) => spy.mock.calls.map((call) => String(call[0])));

			expect(launches).toHaveLength(1);
			expect(
				touched.filter((file) => !path.resolve(file).startsWith(RUN_DIRECTORY)),
			).toBeEmpty();
		});

		it("should remove the run folder when a write fails", ({ expect }) => {
			expect.assertions(3);

			const { dependencies, fileSystem, launches, volume } = fakeHostDependencies();
			const failingWrite = {
				...dependencies,
				fileSystem: {
					...fileSystem,
					writeFileSync: () => {
						throw new Error("EACCES: permission denied");
					},
				},
			};

			const refusal = startHostRun(failingWrite, launchMessage());

			expect(refusal).toStrictEqual(new Error("EACCES: permission denied"));
			expect(refusal).toHaveProperty("cause", new Error("EACCES: permission denied"));
			expect([launches, volume.existsSync(RUN_DIRECTORY)]).toStrictEqual([[], false]);
		});

		it("should remove the run folder when Studio fails to start", ({ expect }) => {
			expect.assertions(2);

			const { dependencies, volume } = fakeHostDependencies({
				launch: () => {
					throw new Error("spawn failed");
				},
			});

			expect(startHostRun(dependencies, launchMessage())).toStrictEqual(
				new Error("spawn failed"),
			);
			expect(volume.existsSync(RUN_DIRECTORY)).toBeFalse();
		});

		it("should relay output and the run's own Studio log once each change", ({ expect }) => {
			expect.assertions(3);

			const { dependencies, launches, volume } = fakeHostDependencies();
			const run = startedRun(dependencies, launchMessage());
			const [request] = launches;
			assert(request !== undefined);
			const hostScript = request.runScriptFile;
			volume.writeFileSync(request.outputFile, "hello\n");
			volume.writeFileSync(
				path.join(HOST_LOGS, "0.1_Studio_X_last.log"),
				`ran ${hostScript}\n`,
			);

			expect(run.poll()).toStrictEqual([
				{ data: "hello\n", type: "output" },
				{ name: "0.1_Studio_X_last.log", text: `ran ${CLIENT_SCRIPT}\n`, type: "log" },
			]);
			expect(run.poll()).toBeEmpty();

			volume.writeFileSync(request.outputFile, "hello\nbye\n");

			expect(run.poll()).toStrictEqual([{ data: "hello\nbye\n", type: "output" }]);
		});

		it("should relay the run's Studio log after a poll read only the start of its header", ({
			expect,
		}) => {
			expect.assertions(2);

			const { dependencies, launches, volume } = fakeHostDependencies();
			const run = startedRun(dependencies, launchMessage());
			const logPath = path.join(HOST_LOGS, "0.1_Studio_X_last.log");
			volume.writeFileSync(logPath, "[FLog::Output] All use of Roblox services\n");

			expect(run.poll()).toBeEmpty();

			volume.appendFileSync(logPath, `Command line:\n${launches[0]!.runScriptFile}\n`);

			expect(run.poll()).toMatchObject([{ name: "0.1_Studio_X_last.log", type: "log" }]);
		});

		it("should relay each launch step once", ({ expect }) => {
			expect.assertions(3);

			const { dependencies, studio } = fakeHostDependencies();
			const launchStep = vi
				.fn<() => string>()
				.mockReturnValue("the helper has not started Studio");
			const run = startedRun(
				{ ...dependencies, launch: () => ({ ...studio.process, launchStep }) },
				launchMessage(),
			);

			expect(run.poll()).toStrictEqual([
				{ step: "the helper has not started Studio", type: "started" },
			]);
			expect(run.poll()).toBeEmpty();

			launchStep.mockReturnValue("Studio process 5 started after 9ms");

			expect(run.poll()).toStrictEqual([
				{ step: "Studio process 5 started after 9ms", type: "started" },
			]);
		});

		it("should write one line with the longest poll gap when it finds the run's Studio log", ({
			expect,
		}) => {
			expect.assertions(2);

			let nowMs = 100;
			const { dependencies, launches, studio, volume } = fakeHostDependencies({
				now: () => nowMs,
			});
			const run = startedRun(
				{
					...dependencies,
					launch: (request) => {
						dependencies.launch(request);
						return {
							...studio.process,
							launchStep: () => "Studio process 5 started after 9ms",
						};
					},
				},
				launchMessage(),
			);
			nowMs = 1100;
			run.poll();
			nowMs = 5600;
			run.poll();

			expect(dependencies.writeLine).not.toHaveBeenCalled();

			const logPath = path.join(HOST_LOGS, "0.1_Studio_X_last.log");
			volume.writeFileSync(logPath, `ran ${launches[0]!.runScriptFile}\n`);
			nowMs = 6600;
			run.poll();
			volume.appendFileSync(logPath, "more\n");
			nowMs = 20_000;
			run.poll();
			run.remove();

			expect(dependencies.writeLine).toHaveBeenCalledExactlyOnceWith(
				"studio-host: found 0.1_Studio_X_last.log (Studio process 5 started after 9ms); the longest time between two polls was 4500ms.",
			);
		});

		it("should write one line with the longest poll gap when it removes a run without a Studio log", ({
			expect,
		}) => {
			expect.assertions(2);

			let nowMs = 100;
			const { dependencies, volume } = fakeHostDependencies({ now: () => nowMs });
			const run = startedRun(dependencies, launchMessage());
			nowMs = 3100;
			run.poll();
			nowMs = 4100;
			run.poll();
			run.remove();

			expect(dependencies.writeLine).toHaveBeenCalledExactlyOnceWith(
				"studio-host: found no Studio log; the longest time between two polls was 3000ms.",
			);
			expect(volume.existsSync(RUN_DIRECTORY)).toBeFalse();
		});

		it("should remove a run whose folder is already gone", ({ expect }) => {
			expect.assertions(1);

			const { dependencies, volume } = fakeHostDependencies();
			const run = startedRun(dependencies, launchMessage());
			volume.rmSync(RUN_DIRECTORY, { recursive: true });

			run.remove();

			expect(dependencies.sleepAsync).not.toHaveBeenCalled();
		});

		it("should relay nothing before Studio writes", ({ expect }) => {
			expect.assertions(1);

			const { dependencies } = fakeHostDependencies({ studioLogDirectory: undefined });
			const run = startedRun(dependencies, launchMessage());

			expect(run.poll()).toBeEmpty();
		});
	});
});
