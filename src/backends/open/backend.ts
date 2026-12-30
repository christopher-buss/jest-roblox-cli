import { ConfigError } from "../../config/errors.ts";
import type { CliOptions, ParallelCount } from "../../config/resolved/resolved-config.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import type { ChildProcessRunner } from "../../process/child-process.ts";
import { VM_HOST_POOL_SIZE } from "../../protocol/backends/studio.ts";
import type { Backend } from "../dispatch-request.ts";
import type { BackendKind, BackendOf, DispatchBase } from "../interface.ts";
import { physicalCoreCount } from "../r-engine/physical-cores.ts";
import type { BackendConfigSource, BackendSettings } from "../selection/backend-settings.ts";
import { isStudioDiscoverable, resolveBackendSettings } from "../selection/backend-settings.ts";
import { BACKEND_CAPABILITIES, type BackendCapabilities } from "../selection/capabilities.ts";
import type { StudioInstalledCheck } from "../selection/selection.ts";
import { StudioMcpBackend } from "../studio-mcp/studio-mcp.ts";
import { StudioCliBackend } from "../studio/cli/cli.ts";
import { StudioBackend } from "../studio/plugin/studio.ts";
import {
	nodeWebSocketServerFactory,
	type WebSocketServerFactory,
} from "../studio/plugin/web-socket-server-factory.ts";
import { OpenCloudBackend } from "./cloud/cloud.ts";
import {
	importLocalBackendAsync,
	type LocalBackendDependencies,
	type LocalBackendLoader,
} from "./local-backend.ts";

/** Inputs of {@link openBackend}. */
export interface OpenBackendRequest {
	/** Runs subprocess commands for local backends. */
	readonly childProcess: ChildProcessRunner;
	/** Parsed command-line options. */
	readonly cli: CliOptions;
	/** The config of the run's mode. */
	readonly config: BackendConfigSource;
	/** Reads the available physical CPU core count for r-engine. */
	readonly countPhysicalCores?: (host: Pick<OpenBackendRequest, "platform">) => number;
	/** File system the backend reads and writes. */
	readonly fileSystem: FileSystem;
	/** Reports whether Studio is installed, for the `auto` backend. */
	readonly isStudioInstalled?: StudioInstalledCheck;
	/**
	 * Builds the lute or r-engine backend on its first dispatch. Defaults to
	 * {@link importLocalBackendAsync}.
	 */
	readonly loadLocalBackendAsync?: LocalBackendLoader;
	/** The operating system the backend runs on. */
	readonly platform: NodeJS.Platform;
	/** Opens the result server of the Studio backends. */
	readonly webSocketServerFactory?: WebSocketServerFactory;
	/** Whether the run is a workspace run. */
	readonly workspace: boolean;
}

interface BackendDependencies extends LocalBackendDependencies {
	readonly loadLocalBackendAsync: LocalBackendLoader;
	readonly platform: NodeJS.Platform;
	readonly webSocketServerFactory: WebSocketServerFactory;
}

/**
 * Resolves the backend kind, checks the run fits it, and builds it.
 *
 * @param request - CLI options, config, run layout and seams.
 * @returns The backend the run dispatches to.
 * @throws Error when the backend cannot serve the workspace or the VM
 *   parallelism, or its settings do not resolve.
 * @throws ConfigError when jestPatches is on and the backend does not build the
 *   place.
 */
export function openBackend({
	childProcess,
	cli,
	config,
	countPhysicalCores = physicalCoreCount,
	fileSystem,
	isStudioInstalled = isStudioDiscoverable,
	loadLocalBackendAsync = importLocalBackendAsync,
	platform,
	webSocketServerFactory = nodeWebSocketServerFactory,
	workspace,
}: OpenBackendRequest): Backend {
	const settings = resolveBackendSettings({
		childProcess,
		cli,
		config,
		fileSystem,
		isStudioInstalled,
		platform,
		workspace,
	});
	const capabilities = BACKEND_CAPABILITIES[settings.kind];
	if (workspace && capabilities.workspaceRefusal !== undefined) {
		throw new Error(capabilities.workspaceRefusal);
	}

	assertVmParallel(capabilities, config.experimentalVmParallel);
	if (config.jestPatches === true && !capabilities.opensPlaceFile) {
		throw new ConfigError(
			`jestPatches needs a backend that builds the place, and the ${settings.kind} backend does not.`,
			"Use a backend that builds the place, such as studio-cli, or turn jestPatches off.",
		);
	}

	return createBackend(settings, {
		childProcess,
		countPhysicalCores: () => countPhysicalCores({ platform }),
		fileSystem,
		loadLocalBackendAsync,
		platform,
		webSocketServerFactory,
	});
}

function lazyBackend<Kind extends BackendKind, Request extends DispatchBase>(
	kind: Kind,
	loadAsync: () => Promise<BackendOf<Kind, Request>>,
): BackendOf<Kind, Request> {
	return {
		kind,
		runTestsAsync: async (request) => {
			const backend = await loadAsync();
			return backend.runTestsAsync(request);
		},
	};
}

function createBackend(
	settings: BackendSettings,
	{ loadLocalBackendAsync, platform, webSocketServerFactory, ...local }: BackendDependencies,
): Backend {
	const { childProcess, fileSystem } = local;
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
			platform,
			webSocketServerFactory,
		});
	}

	if (settings.kind === "studio-mcp") {
		const { kind: _kind, ...options } = settings;
		return new StudioMcpBackend({ ...options, childProcess, fileSystem, platform });
	}

	if (settings.kind === "r-engine") {
		return lazyBackend(settings.kind, async () => loadLocalBackendAsync(settings, local));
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
