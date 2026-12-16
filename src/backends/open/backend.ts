import type { CliOptions, ParallelCount } from "../../config/resolved-config.ts";
import { VM_HOST_POOL_SIZE } from "../../protocol/studio.ts";
import type { ChildProcessRunner } from "../../utils/child-process.ts";
import { nodeChildProcessRunner } from "../../utils/child-process.ts";
import type { FileSystem } from "../../utils/file-system.ts";
import type {
	BackendConfigSource,
	BackendSettings,
	StudioInstalledCheck,
} from "../backend-settings.ts";
import { isStudioDiscoverable, resolveBackendSettings } from "../backend-settings.ts";
import type { Backend } from "../dispatch-request.ts";
import type { BackendKind } from "../interface.ts";
import { physicalCoreCount } from "../r-engine/physical-cores.ts";
import { StudioBackend } from "../studio.ts";
import { StudioCliBackend } from "../studio/cli/cli.ts";
import {
	nodeWebSocketServerFactory,
	type WebSocketServerFactory,
} from "../web-socket-server-factory.ts";
import { OpenCloudBackend } from "./cloud/cloud.ts";

export interface BackendCapabilities {
	readonly opensPlaceFile: boolean;
	readonly vmParallelRefusal?: string;
	readonly workspaceRefusal?: string;
}

/** Inputs of {@link openBackend}. */
export interface OpenBackendRequest {
	/** Runs subprocess commands for local backends. */
	readonly childProcess?: ChildProcessRunner;
	/** Parsed command-line options. */
	readonly cli: CliOptions;
	/** The config of the run's mode. */
	readonly config: BackendConfigSource & {
		/** How many Luau VMs each Studio session runs tests in. */
		readonly experimentalVmParallel?: ParallelCount | undefined;
	};
	/** Reads the available physical CPU core count for r-engine. */
	readonly countPhysicalCores?: () => number;
	/** File system the backend reads and writes. */
	readonly fileSystem: FileSystem;
	/** Reports whether Studio is installed, for the `auto` backend. */
	readonly isStudioInstalled?: StudioInstalledCheck;
	/** Opens the result server of the Studio backends. */
	readonly webSocketServerFactory?: WebSocketServerFactory;
	/** Whether the run is a workspace run. */
	readonly workspace: boolean;
}

export const BACKEND_CAPABILITIES: Readonly<Record<BackendKind, BackendCapabilities>> = {
	"open-cloud": {
		opensPlaceFile: true,
		vmParallelRefusal:
			"--experimental-vm-parallel is Studio-only: an Open Cloud session has no " +
			"second Luau VM to run a project in. Use --parallel to shard the run " +
			"across Open Cloud sessions instead.",
	},
	"r-engine": {
		opensPlaceFile: true,
		vmParallelRefusal:
			"--experimental-vm-parallel is Studio-only: use --workers to size the r-engine batch.",
		workspaceRefusal: "The r-engine backend does not support workspace runs",
	},
	"studio": { opensPlaceFile: false },
	"studio-cli": { opensPlaceFile: true },
};

interface BackendDependencies {
	childProcess: ChildProcessRunner;
	countPhysicalCores: () => number;
	fileSystem: FileSystem;
	webSocketServerFactory: WebSocketServerFactory;
}

/**
 * Resolves the backend kind, checks the run fits it, and builds it.
 *
 * @param request - CLI options, config, run layout and seams.
 * @returns The backend the run dispatches to.
 * @throws Error when the backend cannot serve the workspace or the VM
 *   parallelism, or its settings do not resolve.
 */
export function openBackend({
	childProcess = nodeChildProcessRunner,
	cli,
	config,
	countPhysicalCores = physicalCoreCount,
	fileSystem,
	isStudioInstalled = isStudioDiscoverable,
	webSocketServerFactory = nodeWebSocketServerFactory,
	workspace,
}: OpenBackendRequest): Backend {
	const settings = resolveBackendSettings({ cli, config, isStudioInstalled });
	const capabilities = BACKEND_CAPABILITIES[settings.kind];
	if (workspace && capabilities.workspaceRefusal !== undefined) {
		throw new Error(capabilities.workspaceRefusal);
	}

	assertVmParallel(capabilities, config.experimentalVmParallel);
	return createBackend(settings, {
		childProcess,
		countPhysicalCores,
		fileSystem,
		webSocketServerFactory,
	});
}

function lazyRengineBackend(
	{ kind, ...options }: Extract<BackendSettings, { kind: "r-engine" }>,
	{
		childProcess,
		countPhysicalCores,
		fileSystem,
	}: Pick<BackendDependencies, "childProcess" | "countPhysicalCores" | "fileSystem">,
): Backend {
	return {
		kind,
		runTestsAsync: async (request) => {
			const { RengineBackend } = await import("../r-engine/r-engine.ts");
			const { createRengineLauncher } = await import("../r-engine/process.ts");
			const backend = new RengineBackend({
				...options,
				countPhysicalCores,
				fileSystem,
				launcher: createRengineLauncher(childProcess),
			});
			return backend.runTestsAsync(request);
		},
	};
}

function createBackend(
	settings: BackendSettings,
	{ childProcess, countPhysicalCores, fileSystem, webSocketServerFactory }: BackendDependencies,
): Backend {
	if (settings.kind === "studio") {
		return new StudioBackend({
			port: settings.port,
			webSocketServerFactory,
		});
	}

	if (settings.kind === "studio-cli") {
		const { kind: _kind, ...options } = settings;
		return new StudioCliBackend({
			...options,
			childProcess,
			fileSystem,
			webSocketServerFactory,
		});
	}

	if (settings.kind === "r-engine") {
		return lazyRengineBackend(settings, { childProcess, countPhysicalCores, fileSystem });
	}

	return new OpenCloudBackend(settings.credentials, { fileSystem });
}

function assertVmParallel(
	capabilities: BackendCapabilities,
	vmParallel: ParallelCount | undefined,
): void {
	if (vmParallel === undefined) {
		return;
	}

	if (capabilities.vmParallelRefusal !== undefined) {
		throw new Error(capabilities.vmParallelRefusal);
	}

	if (typeof vmParallel === "number" && vmParallel > VM_HOST_POOL_SIZE) {
		throw new Error(
			`--experimental-vm-parallel ${vmParallel.toString()} is more than the Studio plugin ` +
				`ships ${VM_HOST_POOL_SIZE.toString()} VM hosts. Pass at most ` +
				`${VM_HOST_POOL_SIZE.toString()}, or pass the flag bare for one VM per project ` +
				"up to that cap.",
		);
	}
}
