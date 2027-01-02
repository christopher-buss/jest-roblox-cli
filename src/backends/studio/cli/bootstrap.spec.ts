import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import * as path from "node:path";
import { describe, it } from "vitest";

import { projectJob } from "#test/helpers/unit/project-job.ts";
import { createResolvedConfig } from "#test/helpers/unit/resolved-config.ts";
import initSource from "../../../../plugin/src/init.server.luau";
import runModeSource from "../../../../plugin/src/test-in-run-mode.server.luau";
import type { ResolvedConfig } from "../../../config/resolved/resolved-config.ts";
import { RUN_SIDE_CHANNEL_ATTRIBUTE } from "../../../protocol/backends/studio.ts";
import type { ProjectJob } from "../../interface.ts";
import type { RunPayloadRequest } from "../plugin/plugin-payload.ts";
import { buildStudioArgs, studioOutputFile } from "./bootstrap.ts";

const PLUGIN_SOURCES: Record<string, string> = {
	"init.server.luau": initSource,
	"test-in-run-mode.server.luau": runModeSource,
};

const WORK_DIRECTORY = path.resolve("/repo/.jest-roblox/studio-cli");

function job(displayName: string, overrides: Partial<ResolvedConfig> = {}): ProjectJob {
	return projectJob({
		config: {
			...createResolvedConfig(),
			backend: "studio-cli",
			rootDir: "/repo",
			...overrides,
		},
		displayName,
		testFiles: [`${displayName}/test.spec.ts`],
	});
}

function writeBootstrap({
	jobs = [job("alpha")],
	vmParallel,
}: {
	jobs?: RunPayloadRequest["jobs"];
	vmParallel?: RunPayloadRequest["vmParallel"];
} = {}) {
	const { fileSystem } = createMemoryFileSystem();
	fileSystem.mkdirSync(WORK_DIRECTORY, { recursive: true });
	const args = buildStudioArgs({
		bail: false,
		fileSystem,
		jobs,
		placeFile: path.join(WORK_DIRECTORY, "place.rbxl"),
		pluginKey: undefined,
		port: 4321,
		requestId: "request-1",
		runBudgetMs: 300_000,
		vmParallel,
		workDirectory: WORK_DIRECTORY,
		workspace: false,
	});
	const bootstrap = fileSystem.readFileSync(args[args.indexOf("--runScriptFile") + 1]!, "utf8");
	return { args, bootstrap };
}

describe("bootstrap", () => {
	describe(buildStudioArgs, () => {
		it("should point Studio at the place, the bootstrap and the output log", ({ expect }) => {
			expect.assertions(2);

			const { args } = writeBootstrap();

			expect(args[args.indexOf("--outputFile") + 1]).toContain("output.log");
			expect(args).toContain("--quitAfterExecution");
		});

		it("should leave the stubs to the place it opens", ({ expect }) => {
			expect.assertions(1);

			const { bootstrap } = writeBootstrap({
				jobs: [{ ...job("alpha"), runtimeInjectionPaths: ["ReplicatedStorage/alpha"] }],
			});

			expect(bootstrap).toContain('"runtimeStubMounts":[]');
		});

		it("should carry the requested VM count in the bootstrap payload", ({ expect }) => {
			expect.assertions(1);

			const { bootstrap } = writeBootstrap({
				jobs: [job("alpha"), job("beta")],
				vmParallel: 2,
			});

			expect(bootstrap).toContain('"vmParallel":2');
		});

		it("should omit the VM count from the bootstrap payload when not vm-parallel", ({
			expect,
		}) => {
			expect.assertions(1);

			const { bootstrap } = writeBootstrap();

			expect(bootstrap).not.toContain("vmParallel");
		});

		it("should go on to ExecuteRunModeAsync when the side channel cannot be set", ({
			expect,
		}) => {
			expect.assertions(2);

			const { bootstrap } = writeBootstrap();
			const guard = bootstrap.indexOf(
				[
					"if not sideChannelSet then",
					'\tprint("studio-cli: failed to set the run side channel: " .. tostring(sideChannelError))',
					"end",
				].join("\n"),
			);

			expect(guard).toBeGreaterThan(-1);
			expect(guard).toBeLessThan(bootstrap.indexOf("ExecuteRunModeAsync"));
		});

		it("should open every socket through one retrying call site", ({ expect }) => {
			expect.assertions(3);

			const { bootstrap } = writeBootstrap();

			expect(bootstrap.split("CreateWebStreamClient")).toHaveLength(2);
			expect(bootstrap).toContain("task.wait(0.25)");
			expect(bootstrap).toContain("os.clock() - openStart >= 10");
		});

		it("should send the result on the start socket while it is still open", ({ expect }) => {
			expect.assertions(2);

			const { bootstrap } = writeBootstrap();
			const run = bootstrap.indexOf("ExecuteRunModeAsync");

			expect(bootstrap.indexOf('connect("start")')).toBeLessThan(run);
			expect(bootstrap.slice(run)).toContain(
				[
					"if not socketOpen or socketClosed then",
					"\tif socket ~= nil then",
					"\t\tpcall(function()",
					"\t\t\tsocket:Close()",
					"\t\tend)",
					"\tend",
					'\tif not connect("result") then',
					"\t\treturn",
					"\tend",
					"end",
					"send(HttpService:JSONEncode(message))",
				].join("\n"),
			);
		});

		it("should escape a config value containing the Luau long-string terminator", ({
			expect,
		}) => {
			expect.assertions(2);

			const { bootstrap } = writeBootstrap({
				jobs: [job("alpha", { testNamePattern: "x]=]y" })],
			});

			expect(bootstrap).toContain("JSONDecode([==[");
			expect(bootstrap).toContain("x]=]y");
		});
	});

	describe(studioOutputFile, () => {
		it("should log inside the work directory", ({ expect }) => {
			expect.assertions(1);

			expect(studioOutputFile(WORK_DIRECTORY)).toBe(path.join(WORK_DIRECTORY, "output.log"));
		});
	});

	describe("protocol version parity", () => {
		it.for(["init.server.luau", "test-in-run-mode.server.luau"])(
			"should read the protocol version from the generated module in %s",
			(file, { expect }) => {
				expect.assertions(1);

				expect(PLUGIN_SOURCES[file]).toContain("Protocol.studio.protocolVersion");
			},
		);

		it("should read the pluginKey field the studio-cli payload sends", ({ expect }) => {
			expect.assertions(1);

			expect(runModeSource).toContain("testArgs.pluginKey");
		});

		it("should hand the studio-cli bootstrap payload over the attribute the runner reads", ({
			expect,
		}) => {
			expect.assertions(1);

			const { bootstrap } = writeBootstrap();

			expect(bootstrap).toContain(
				`ServerStorage:SetAttribute("${RUN_SIDE_CHANNEL_ATTRIBUTE}",`,
			);
		});

		it("should keep the side channel off ReplicatedStorage, which Server Authority strips of long string attributes", ({
			expect,
		}) => {
			expect.assertions(1);

			const { bootstrap } = writeBootstrap();

			expect(bootstrap).not.toContain("ReplicatedStorage");
		});
	});
});
