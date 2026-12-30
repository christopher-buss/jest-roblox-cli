import { fromAny } from "@total-typescript/shoehorn";

import { describe, it, vi } from "vitest";

import type { ManagedPluginInstall } from "../plugin/runner-plugin.ts";
import type { StudioCliLauncher, StudioCliLaunchRequest, StudioCliProcess } from "./cli-types.ts";
import type { StudioHostConnector, StudioHostRun } from "./host/host-launcher.ts";
import { runLauncherOpener } from "./run-launcher.ts";

const WORK_DIRECTORY = "C:/repo/.jest-roblox/studio-cli";
const STUDIO_PATH = "C:/Studio/RobloxStudioBeta.exe";

function setup(host: StudioHostRun | undefined) {
	const studio = fromAny<StudioCliProcess, unknown>({});
	const options = {
		connectStudioHostAsync: vi.fn<StudioHostConnector>().mockResolvedValue(host),
		discover: vi.fn<() => string>(() => STUDIO_PATH),
		installPluginAsync: vi
			.fn<(workDirectory: string) => Promise<ManagedPluginInstall | undefined>>()
			.mockResolvedValue(undefined),
		launch: vi.fn<StudioCliLauncher>(() => studio),
	};
	return { open: runLauncherOpener(options), options, studio };
}

describe(runLauncherOpener, () => {
	it("should use the studio host, with no local Studio, when one serves the run", async ({
		expect,
	}) => {
		expect.assertions(3);

		const host = fromAny<StudioHostRun, unknown>({ close: vi.fn<() => void>() });
		const { open, options } = setup(host);

		await expect(open(WORK_DIRECTORY)).resolves.toBe(host);
		expect(options.connectStudioHostAsync).toHaveBeenCalledExactlyOnceWith(WORK_DIRECTORY);
		expect(options.discover).not.toHaveBeenCalled();
	});

	it("should start the discovered Studio here without a studio host", async ({ expect }) => {
		expect.assertions(4);

		const { open, options, studio } = setup(undefined);
		const launcher = await open(WORK_DIRECTORY);
		const request = fromAny<StudioCliLaunchRequest, unknown>({
			placeFile: "C:/repo/game.rbxl",
		});

		expect(launcher.launch(request)).toBe(studio);
		expect(options.launch).toHaveBeenCalledExactlyOnceWith({
			placeFile: "C:/repo/game.rbxl",
			studioPath: STUDIO_PATH,
		});

		await launcher.installPluginAsync();

		expect(options.installPluginAsync).toHaveBeenCalledExactlyOnceWith(WORK_DIRECTORY);
		expect(() => {
			launcher.close();
		}).not.toThrow();
	});
});
