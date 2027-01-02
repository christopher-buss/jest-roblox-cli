import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import type { Except } from "type-fest";
import { describe, it } from "vitest";

import { headlessStudioInstall } from "#test/helpers/unit/headless-studio-install.ts";
import type { BackendSelection, BackendSelectionRequest } from "./selection.ts";
import { selectBackend } from "./selection.ts";

const PLATFORMS = ["win32", "darwin"] as const;
const HEADLESS = {
	autoReason: "Headless Studio available",
	kind: "studio-mcp",
} satisfies BackendSelection;

type SelectionConfig = BackendSelectionRequest["config"];

function select({
	channel = "zheadlessdaemon",
	config,
	...request
}: Partial<Except<BackendSelectionRequest, "config">> & {
	channel?: string;
	config?: Partial<SelectionConfig>;
} = {}): {
	commands: number;
	selection: BackendSelection;
} {
	const { childProcess, commands, studioPath } = headlessStudioInstall({ channel });
	const selection = selectBackend({
		childProcess,
		cli: {},
		config: { backend: "auto", studioPath, ...config },
		environment: {},
		fileSystem: createMemoryFileSystem({ [studioPath]: "studio" }).fileSystem,
		isStudioInstalled: () => false,
		platform: "win32",
		workspace: false,
		...request,
	});
	return { commands: commands.length, selection };
}

const REFUSED_RUNS: ReadonlyArray<{
	obstacle: string;
	request: NonNullable<Parameters<typeof select>[0]>;
}> = [
	{
		obstacle: "The studio-mcp backend does not support workspace runs",
		request: { workspace: true },
	},
	{
		obstacle:
			"--experimental-vm-parallel needs the Studio plugin: the studio-mcp backend runs " +
			"one Luau VM in each Headless Studio place.",
		request: { config: { experimentalVmParallel: 2 } },
	},
	{ obstacle: "--headed needs a Studio window", request: { cli: { headed: true } } },
	{
		obstacle: "JEST_ROBLOX_STUDIO_HOME is set",
		request: { environment: { JEST_ROBLOX_STUDIO_HOME: "/studio-home" } },
	},
];

describe(selectBackend, () => {
	it.for(PLATFORMS)(
		"should select studio-mcp on %s where Headless Studio is available",
		(platform, { expect }) => {
			expect.assertions(1);

			expect(select({ platform }).selection).toStrictEqual(HEADLESS);
		},
	);

	it.for(PLATFORMS.flatMap((platform) => REFUSED_RUNS.map((run) => ({ ...run, platform }))))(
		"should select studio-cli on $platform with no command: $obstacle",
		({ obstacle, platform, request }, { expect }) => {
			expect.assertions(1);

			expect(select({ ...request, platform })).toStrictEqual({
				commands: 0,
				selection: { autoReason: `Studio installed; ${obstacle}`, kind: "studio-cli" },
			});
		},
	);

	it("should say why the machine offers no Headless Studio", ({ expect }) => {
		expect.assertions(1);

		expect(select({ channel: "production" }).selection).toStrictEqual({
			autoReason: "Studio installed; Studio channel is production, not zheadlessdaemon",
			kind: "studio-cli",
		});
	});

	it("should select open-cloud with no command where Studio is not installed", ({ expect }) => {
		expect.assertions(1);

		expect(select({ config: { studioPath: undefined } })).toStrictEqual({
			commands: 0,
			selection: { autoReason: "Studio not found", kind: "open-cloud" },
		});
	});

	it.for(["open-cloud", "r-engine", "studio", "studio-cli", "studio-mcp"] as const)(
		"should keep an explicit %s backend and start no command",
		(backend, { expect }) => {
			expect.assertions(1);

			expect(select({ config: { backend } })).toStrictEqual({
				commands: 0,
				selection: { kind: backend },
			});
		},
	);
});
