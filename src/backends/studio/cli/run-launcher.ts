import type { ManagedPluginInstall } from "../plugin/runner-plugin.ts";
import type { StudioCliLauncher } from "./cli-types.ts";
import type { StudioHostConnector, StudioHostRun } from "./host/host-launcher.ts";

export interface RunLauncherOptions {
	readonly connectStudioHostAsync: StudioHostConnector;
	readonly discover: () => string;
	readonly installPluginAsync: (
		workDirectory: string,
	) => Promise<ManagedPluginInstall | undefined>;
	readonly launch: StudioCliLauncher;
}

export type RunLauncherOpener = (workDirectory: string) => Promise<StudioHostRun>;

export function runLauncherOpener(options: RunLauncherOptions): RunLauncherOpener {
	return async (workDirectory) => {
		const host = await options.connectStudioHostAsync(workDirectory);
		if (host !== undefined) {
			return host;
		}

		const studioPath = options.discover();

		return {
			close: noOp,
			installPluginAsync: async () => options.installPluginAsync(workDirectory),
			launch: (request) => options.launch({ ...request, studioPath }),
		};
	};
}

function noOp(): void {
	// A local run holds no connection to close.
}
