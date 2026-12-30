import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { OcaleRunner } from "@isentinel/roblox-runner";
import { fromAny } from "@total-typescript/shoehorn";

import { createHash } from "node:crypto";
import * as path from "node:path";
import process from "node:process";
import type { Except } from "type-fest";
import { describe, it, vi } from "vitest";

import { posixPath } from "#test/helpers/posix-path.ts";
import { headlessStudioInstall } from "#test/helpers/unit/headless-studio-install.ts";
import {
	getLastCreatedServer,
	MockWebSocketServer,
	mockWebSocketServerFactory as webSocketServerFactory,
} from "#test/helpers/unit/mock-web-socket-server.ts";
import { createResolvedConfig } from "#test/helpers/unit/resolved-config.ts";
import type { CliOptions, ResolvedConfig } from "../../config/resolved/resolved-config.ts";
import type { ChildProcessRunner } from "../../process/child-process.ts";
import type { Backend } from "../dispatch-request.ts";
import { openBackend, type OpenBackendRequest } from "./backend.ts";
import type { LocalBackendDependencies, LocalBackendLoader } from "./local-backend.ts";

type SingleRequest = Except<
	OpenBackendRequest,
	"childProcess" | "fileSystem" | "platform" | "workspace"
> &
	Partial<Pick<OpenBackendRequest, "childProcess" | "fileSystem" | "platform">>;

const noChildProcess = fromAny<ChildProcessRunner, unknown>({});

type RojoCallback = (error: Error | null, stdout: string, stderr: string) => void;

// oxlint-disable-next-line typescript/require-await -- a throw becomes a rejection, as the pipeline sees it
async function resolveBackendAsync(request: SingleRequest): Promise<Backend> {
	return openBackend({
		childProcess: noChildProcess,
		fileSystem: createMemoryFileSystem().fileSystem,
		platform: "linux",
		workspace: false,
		...request,
	});
}

function makeConfig(overrides: Partial<ResolvedConfig> = {}): ResolvedConfig {
	return { ...createResolvedConfig(), studioHost: "off", ...overrides };
}

function execWithoutRojo(...args: [string, Array<string>, object, RojoCallback]): void {
	const missing = Object.assign(new Error("spawn rojo ENOENT"), { code: "ENOENT" });
	args[3](args[0] === "rojo" ? missing : null, "", "");
}

function makeCli(overrides: Partial<CliOptions> = {}): CliOptions {
	return overrides;
}

function stubNoCredentials(): void {
	vi.stubEnv("ROBLOX_OPEN_CLOUD_API_KEY", undefined);
	vi.stubEnv("ROBLOX_UNIVERSE_ID", undefined);
	vi.stubEnv("ROBLOX_PLACE_ID", undefined);
	vi.stubEnv("JEST_ROBLOX_OPEN_CLOUD_API_KEY", undefined);
	vi.stubEnv("JEST_ROBLOX_UNIVERSE_ID", undefined);
	vi.stubEnv("JEST_ROBLOX_PLACE_ID", undefined);
}

function stubNoStudioPath(): void {
	vi.stubEnv("JEST_ROBLOX_STUDIO_PATH", undefined);
}

function stubCredentials(): void {
	vi.stubEnv("ROBLOX_OPEN_CLOUD_API_KEY", "test-key");
	vi.stubEnv("ROBLOX_UNIVERSE_ID", "123");
	vi.stubEnv("ROBLOX_PLACE_ID", "456");
}

const LOCAL_KINDS = ["r-engine"] as const;

function oneJobRequest(config: ResolvedConfig): never {
	return fromAny({
		jobs: [{ config, displayName: "project", testFiles: ["test.spec.ts"] }],
		runSettings: config,
	});
}

describe(openBackend, () => {
	it("should select studio-cli for auto when Studio is not on the Headless channel", async ({
		expect,
	}) => {
		expect.assertions(1);

		vi.spyOn(process.stderr, "write").mockReturnValue(true);

		const backend = await resolveBackendAsync({
			childProcess: headlessStudioInstall({ channel: "production" }).childProcess,
			cli: makeCli(),
			config: makeConfig({ backend: "auto" }),
			isStudioInstalled: () => true,
			platform: "win32",
		});

		expect(backend.constructor.name).toBe("StudioCliBackend");
	});

	it("should select open-cloud for auto when Studio is not installed", async ({ expect }) => {
		expect.assertions(1);

		stubNoStudioPath();
		stubCredentials();
		vi.spyOn(process.stderr, "write").mockReturnValue(true);

		const backend = await resolveBackendAsync({
			cli: makeCli(),
			config: makeConfig({ backend: "auto" }),
			isStudioInstalled: () => false,
		});

		expect(backend.constructor.name).toBe("OpenCloudBackend");
	});

	it("should reuse a proven Open Cloud place from the supplied filesystem", async ({
		expect,
	}) => {
		expect.assertions(3);

		stubNoStudioPath();
		stubCredentials();
		vi.spyOn(process.stderr, "write").mockReturnValue(true);
		const rootDirectory = path.resolve("fixture");
		const placeFile = path.join(rootDirectory, "place.rbxl");
		const { fileSystem } = createMemoryFileSystem({ [placeFile]: "place" });
		const config = makeConfig({ backend: "auto", placeFile, rootDir: rootDirectory });
		fileSystem.mkdirSync(path.join(rootDirectory, ".jest-roblox"), { recursive: true });
		fileSystem.writeFileSync(
			path.join(rootDirectory, ".jest-roblox", "upload-cache.json"),
			JSON.stringify({
				entries: {
					[`123/456/${posixPath(placeFile)}`]: {
						hash: createHash("sha256").update("place").digest("hex"),
						versionNumber: 42,
					},
				},
				version: 2,
			}),
		);
		const upload = vi
			.spyOn(OcaleRunner.prototype, "uploadPlaceAsync")
			.mockRejectedValue(new Error("The proven place should not be uploaded"));
		const execute = vi.spyOn(OcaleRunner.prototype, "executeScriptAsync").mockResolvedValue({
			durationMs: 1,
			outputs: [JSON.stringify({ entries: [{ jestOutput: "complete", jobIndex: 0 }] })],
		});
		const backend = await resolveBackendAsync({
			cli: makeCli(),
			config,
			fileSystem,
			isStudioInstalled: () => false,
		});
		const result = await backend.runTestsAsync(
			fromAny({
				jobs: [{ config, displayName: "project", testFiles: [] }],
				runSettings: config,
				sharding: { kind: "static", parallel: undefined },
			}),
		);

		expect(result.rawResults[0]!.entry.jestOutput).toBe("complete");
		expect(execute).toHaveBeenCalledWith(expect.objectContaining({ placeVersion: 42 }));
		expect(upload).not.toHaveBeenCalled();
	});

	it("should name the missing credential when auto has neither Studio nor Open Cloud", async ({
		expect,
	}) => {
		expect.assertions(1);

		stubNoStudioPath();
		stubNoCredentials();
		vi.spyOn(process.stderr, "write").mockReturnValue(true);

		await expect(
			resolveBackendAsync({
				cli: makeCli(),
				config: makeConfig({ backend: "auto" }),
				isStudioInstalled: () => false,
			}),
		).rejects.toThrow(/Missing:/);
	});

	it("should select open-cloud when only JEST_ROBLOX_* env vars are set", async ({ expect }) => {
		expect.assertions(1);

		stubNoCredentials();
		vi.stubEnv("JEST_ROBLOX_OPEN_CLOUD_API_KEY", "jest-key");
		vi.stubEnv("JEST_ROBLOX_UNIVERSE_ID", "888");
		vi.stubEnv("JEST_ROBLOX_PLACE_ID", "999");

		const backend = await resolveBackendAsync({
			cli: makeCli(),
			config: makeConfig({ backend: "open-cloud" }),
		});

		expect(backend.constructor.name).toBe("OpenCloudBackend");
	});

	it("should return studio backend for explicit studio config", async ({ expect }) => {
		expect.assertions(1);

		const backend = await resolveBackendAsync({
			cli: makeCli(),
			config: makeConfig({ backend: "studio" }),
		});

		expect(backend.constructor.name).toBe("StudioBackend");
	});

	it("should open an explicit studio backend's server through the server seam", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		onTestFinished(() => {
			vi.useRealTimers();
		});

		const backend = await resolveBackendAsync({
			cli: makeCli(),
			config: makeConfig({ backend: "studio" }),
			webSocketServerFactory,
		});

		const rejection = expect(
			backend.runTestsAsync(fromAny({ jobs: [], runSettings: { timeout: 1 } })),
		).rejects.toThrowWithMessage(Error, /Timed out waiting for Studio plugin connection/);
		await vi.runAllTimersAsync();
		await rejection;

		expect(getLastCreatedServer()).toBeInstanceOf(MockWebSocketServer);
	});

	it("should return studio-cli backend for explicit studio-cli config", async ({ expect }) => {
		expect.assertions(1);

		const backend = await resolveBackendAsync({
			cli: makeCli(),
			config: makeConfig({ backend: "studio-cli" }),
		});

		expect(backend.constructor.name).toBe("StudioCliBackend");
	});

	it("should forward the configured hiddenDesktop to the studio-cli backend", async ({
		expect,
	}) => {
		expect.assertions(1);

		const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
		const config = makeConfig({ backend: "studio-cli", hiddenDesktop: true });

		await resolveBackendAsync({ cli: makeCli(), config, platform: "linux" });

		expect(stderr).toHaveBeenCalledWith(
			"Warning: hiddenDesktop is Windows and macOS only; ignoring it.\n",
		);
	});

	it("should forward the configured Studio path to the studio-cli backend", async ({
		expect,
	}) => {
		expect.assertions(1);

		const rootDirectory = path.resolve("fixture");
		const { fileSystem } = createMemoryFileSystem();
		const configuredPath = path.join(rootDirectory, "configured-studio.exe");
		vi.stubEnv("JEST_ROBLOX_STUDIO_PATH", path.join(rootDirectory, "environment-studio.exe"));

		const config = makeConfig({
			backend: "studio-cli",
			collectCoverage: true,
			placeFile: path.join(rootDirectory, "place.rbxl"),
			rootDir: rootDirectory,
			studioPath: configuredPath,
		});
		const backend = await resolveBackendAsync({ cli: makeCli(), config, fileSystem });

		await expect(backend.runTestsAsync(oneJobRequest(config))).rejects.toThrowWithMessage(
			Error,
			`Roblox Studio not found at studioPath override: ${configuredPath}`,
		);
	});

	it("should skip the relative env plugins folder when the config key reaches studio-cli", async ({
		expect,
	}) => {
		expect.assertions(2);

		const rootDirectory = path.resolve("fixture");
		const studioPath = path.join(rootDirectory, "RobloxStudioBeta.exe");
		const { fileSystem } = createMemoryFileSystem({ [studioPath]: "" });
		vi.stubEnv("JEST_ROBLOX_PLUGINS_DIR", "environment-plugins");
		const rojoMissing: ChildProcessRunner = fromAny({ execFile: execWithoutRojo });

		async function runAsync(pluginsDirectory: string | undefined): Promise<void> {
			const config = makeConfig({
				backend: "studio-cli",
				collectCoverage: true,
				placeFile: path.join(rootDirectory, "place.rbxl"),
				pluginsDirectory,
				rootDir: rootDirectory,
				studioPath,
			});
			const backend = await resolveBackendAsync({
				childProcess: rojoMissing,
				cli: makeCli(),
				config,
				fileSystem,
				platform: "darwin",
			});
			await backend.runTestsAsync(
				fromAny({
					jobs: [{ config, displayName: "project", testFiles: ["test.spec.ts"] }],
					runSettings: config,
				}),
			);
		}

		await expect(runAsync(undefined)).rejects.toThrowWithMessage(
			Error,
			/^JEST_ROBLOX_PLUGINS_DIR must be an absolute path/,
		);
		await expect(runAsync(path.join(rootDirectory, "Plugins"))).rejects.toThrowWithMessage(
			Error,
			"rojo was not found on PATH",
		);
	});

	it.for(LOCAL_KINDS)(
		"should load the %s backend at its first dispatch and delegate the run to it",
		async (kind, { expect }) => {
			expect.assertions(5);

			const config = makeConfig({ backend: kind });
			const childProcess = fromAny<ChildProcessRunner, unknown>({});
			const countPhysicalCores = vi.fn<NonNullable<OpenBackendRequest["countPhysicalCores"]>>(
				() => 6,
			);
			const { fileSystem } = createMemoryFileSystem();
			const result = fromAny<Awaited<ReturnType<Backend["runTestsAsync"]>>, unknown>({
				kind: "result",
			});
			const runTestsAsync = vi.fn<Backend["runTestsAsync"]>(async () => result);
			const loadLocalBackendAsync = vi.fn<
				(settings: unknown, dependencies: LocalBackendDependencies) => Promise<Backend>
			>(async (_settings, dependencies) => {
				dependencies.countPhysicalCores();
				return fromAny<Backend, unknown>({ kind, runTestsAsync });
			});
			const backend = openBackend({
				childProcess,
				cli: makeCli(),
				config,
				countPhysicalCores,
				fileSystem,
				loadLocalBackendAsync: fromAny<LocalBackendLoader, unknown>(loadLocalBackendAsync),
				platform: "linux",
				workspace: false,
			});

			expect(loadLocalBackendAsync).not.toHaveBeenCalled();

			const request = oneJobRequest(config);

			await expect(backend.runTestsAsync(request)).resolves.toBe(result);
			expect(loadLocalBackendAsync).toHaveBeenCalledExactlyOnceWith(
				expect.objectContaining({ kind }),
				expect.objectContaining({ childProcess, fileSystem }),
			);
			expect(countPhysicalCores).toHaveBeenCalledExactlyOnceWith({ platform: "linux" });
			expect(runTestsAsync).toHaveBeenCalledExactlyOnceWith(request);
		},
	);

	it("should reject the run when the local backend fails to load", async ({ expect }) => {
		expect.assertions(1);

		const backend = await resolveBackendAsync({
			cli: makeCli(),
			config: makeConfig({ backend: "r-engine" }),
			loadLocalBackendAsync: fromAny<LocalBackendLoader, unknown>(async () => {
				throw new Error("r-engine unavailable");
			}),
		});

		await expect(backend.runTestsAsync(oneJobRequest(makeConfig()))).rejects.toThrowWithMessage(
			Error,
			"r-engine unavailable",
		);
	});

	it("should reject --experimental-vm-parallel on the r-engine backend", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			resolveBackendAsync({
				cli: makeCli(),
				config: makeConfig({ backend: "r-engine", experimentalVmParallel: 2 }),
			}),
		).rejects.toThrowWithMessage(
			Error,
			"--experimental-vm-parallel is Studio-only: use --workers to size the r-engine batch.",
		);
	});

	it("should accept any --parallel for studio-cli, which runs one session", async ({
		expect,
	}) => {
		expect.assertions(1);

		const backend = await resolveBackendAsync({
			cli: makeCli(),
			config: makeConfig({ backend: "studio-cli", parallel: 3 }),
		});

		expect(backend.constructor.name).toBe("StudioCliBackend");
	});

	it("should reject --experimental-vm-parallel on the open-cloud backend", async ({ expect }) => {
		expect.assertions(1);

		stubCredentials();

		await expect(
			resolveBackendAsync({
				cli: makeCli(),
				config: makeConfig({ backend: "open-cloud", experimentalVmParallel: 2 }),
			}),
		).rejects.toThrowWithMessage(
			Error,
			"--experimental-vm-parallel is Studio-only: an Open Cloud session has no " +
				"second Luau VM to run a project in. Use --parallel to shard the run " +
				"across Open Cloud sessions instead.",
		);
	});

	it("should accept --experimental-vm-parallel on the studio backend", async ({ expect }) => {
		expect.assertions(1);

		const backend = await resolveBackendAsync({
			cli: makeCli(),
			config: makeConfig({ backend: "studio", experimentalVmParallel: "auto" }),
		});

		expect(backend.kind).toBe("studio");
	});

	it("should reject jestPatches on a backend that does not build the place", async ({
		expect,
	}) => {
		expect.assertions(1);

		await expect(
			resolveBackendAsync({
				cli: makeCli(),
				config: makeConfig({ backend: "studio", jestPatches: true }),
			}),
		).rejects.toMatchObject({
			hint: "Use a backend that builds the place, such as studio-cli, or turn jestPatches off.",
			message:
				"jestPatches needs a backend that builds the place, and the studio backend does not.",
		});
	});

	it("should reject an explicit VM count above the hosts the plugin ships", async ({
		expect,
	}) => {
		expect.assertions(1);

		await expect(
			resolveBackendAsync({
				cli: makeCli(),
				config: makeConfig({ backend: "studio", experimentalVmParallel: 8 }),
			}),
		).rejects.toThrowWithMessage(
			Error,
			"--experimental-vm-parallel 8 is more than the Studio plugin " +
				"ships 4 VM hosts. Pass at most 4, or pass the flag bare for one VM per project " +
				"up to that cap.",
		);
	});

	it("should accept a VM count equal to the host pool", async ({ expect }) => {
		expect.assertions(1);

		const backend = await resolveBackendAsync({
			cli: makeCli(),
			config: makeConfig({ backend: "studio", experimentalVmParallel: 4 }),
		});

		expect(backend.kind).toBe("studio");
	});

	it("should return open-cloud backend for explicit open-cloud config", async ({ expect }) => {
		expect.assertions(1);

		stubNoCredentials();

		const backend = await resolveBackendAsync({
			cli: makeCli({ apiKey: "test-key" }),
			config: makeConfig({ backend: "open-cloud", placeId: "456", universeId: "123" }),
		});

		expect(backend.constructor.name).toBe("OpenCloudBackend");
	});

	it.for([
		makeCli({ apiKey: "key" }),
		makeCli({ universeId: "123" }),
		makeCli({ placeId: "456" }),
	])(
		"should surface the precise resolver error for a partial CLI override",
		async (cli, { expect }) => {
			expect.assertions(1);

			stubNoCredentials();

			await expect(
				resolveBackendAsync({ cli, config: makeConfig({ backend: "open-cloud" }) }),
			).rejects.toThrow(/Missing:/);
		},
	);

	it("should reject the studio-mcp backend in a workspace run", ({ expect }) => {
		expect.assertions(1);

		expect(() => {
			openBackend({
				childProcess: noChildProcess,
				cli: makeCli(),
				config: makeConfig({ backend: "studio-mcp" }),
				fileSystem: createMemoryFileSystem().fileSystem,
				platform: "linux",
				workspace: true,
			});
		}).toThrowWithMessage(Error, "The studio-mcp backend does not support workspace runs");
	});

	it("should reject --experimental-vm-parallel on the studio-mcp backend", ({ expect }) => {
		expect.assertions(1);

		expect(() => {
			openBackend({
				childProcess: noChildProcess,
				cli: makeCli(),
				config: makeConfig({ backend: "studio-mcp", experimentalVmParallel: 2 }),
				fileSystem: createMemoryFileSystem().fileSystem,
				platform: "linux",
				workspace: false,
			});
		}).toThrowWithMessage(
			Error,
			"--experimental-vm-parallel needs the Studio plugin: the studio-mcp backend runs " +
				"one Luau VM in each Headless Studio place.",
		);
	});

	it("should run studio-mcp through the configured Studio path", async ({ expect }) => {
		expect.assertions(2);

		const rootDirectory = path.resolve("fixture");
		const configuredPath = path.join(rootDirectory, "configured-studio.exe");
		const config = makeConfig({ backend: "studio-mcp", studioPath: configuredPath });
		const backend = await resolveBackendAsync({ cli: makeCli(), config });

		expect(backend.kind).toBe("studio-mcp");
		await expect(backend.runTestsAsync(oneJobRequest(config))).rejects.toThrowWithMessage(
			Error,
			`Roblox Studio not found at studioPath override: ${configuredPath}`,
		);
	});

	it.for(["win32", "darwin"] as const)(
		"should select studio-mcp for auto on %s where Headless Studio is available",
		async (platform, { expect }) => {
			expect.assertions(1);

			vi.spyOn(process.stderr, "write").mockReturnValue(true);
			const { childProcess, studioPath } = headlessStudioInstall();
			const { fileSystem } = createMemoryFileSystem({ [studioPath]: "studio" });
			const backend = await resolveBackendAsync({
				childProcess,
				cli: makeCli(),
				config: makeConfig({ backend: "auto", studioPath }),
				fileSystem,
				platform,
			});

			expect(backend.kind).toBe("studio-mcp");
		},
	);

	it("should open a studio backend for a workspace run", ({ expect }) => {
		expect.assertions(1);

		const opened = openBackend({
			childProcess: noChildProcess,
			cli: makeCli(),
			config: makeConfig({ backend: "studio" }),
			fileSystem: createMemoryFileSystem().fileSystem,
			platform: "linux",
			workspace: true,
		});

		expect(opened).toStrictEqual(expect.objectContaining({ kind: "studio" }));
	});
});
