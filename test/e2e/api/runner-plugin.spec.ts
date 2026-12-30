import { fromAny } from "@total-typescript/shoehorn";

import * as fs from "node:fs";
import * as path from "node:path";
import { assert, describe, it, type TestContext } from "vitest";

import { installRunnerPluginAsync } from "#src/backends/studio/plugin/runner-plugin.ts";
import { type FileSystem, nodeFileSystem } from "#src/file-system/file-system.ts";
import type { ChildProcessRunner } from "#src/process/child-process.ts";
import { createSandboxDirectory } from "#test/helpers/e2e/sandbox-root.ts";

const HOUR_MS = 60 * 60 * 1000;
const IDLE_MS = 25 * HOUR_MS;
const OTHER_PLUGIN = "JestRobloxRunner.cli-g2-0.9.0-aaaaaaaa.rbxm";

type ExecCallback = (cause: Error | null, stdout: string, stderr: string) => void;

function createPluginHost(onTestFinished: TestContext["onTestFinished"]) {
	const sandbox = createSandboxDirectory();
	onTestFinished(() => {
		fs.rmSync(sandbox, { force: true, recursive: true });
	});
	const plugins = path.join(sandbox, "plugins");
	const usage = path.join(sandbox, "state", "jest-roblox", "managed-plugins");
	fs.mkdirSync(plugins, { recursive: true });

	async function installAsync(overrides: Partial<FileSystem> = {}) {
		const installed = await installRunnerPluginAsync({
			childProcess: fromAny<ChildProcessRunner, unknown>({
				execFile: (
					...[, args, , callback]: [string, Array<string>, object, ExecCallback]
				) => {
					fs.writeFileSync(args[3]!, "rbxm-bytes");
					callback(null, "", "");
				},
			}),
			environment: { LOCALAPPDATA: path.join(sandbox, "state") },
			fileSystem: { ...nodeFileSystem, ...overrides },
			platform: "win32",
			pluginsDirectory: plugins,
			workDirectory: path.join(sandbox, "work"),
		});
		assert(installed !== undefined);
		return installed;
	}

	return { installAsync, plugins, usage };
}

function makeIdle(file: string): void {
	const usedAt = new Date(Date.now() - IDLE_MS);
	fs.utimesSync(file, usedAt, usedAt);
}

function isIdle(file: string): boolean {
	return Date.now() - fs.statSync(file).mtimeMs > 24 * HOUR_MS;
}

function sweepingAfterExistsCheck({
	mark,
	plugin,
}: {
	readonly mark: string;
	readonly plugin: string;
}): Pick<FileSystem, "existsSync"> {
	return {
		existsSync: (file) => {
			const isPresent = fs.existsSync(file);
			if (isIdle(mark)) {
				fs.rmSync(plugin);
			}

			return isPresent;
		},
	};
}

function removingBeforeStat(removed: string): Pick<FileSystem, "statSync"> {
	return {
		statSync: fromAny((...[file, options]: Parameters<FileSystem["statSync"]>) => {
			if (file === removed) {
				fs.rmSync(removed);
			}

			return fs.statSync(file, options);
		}),
	};
}

describe("runner plugin install beside a second sweep on the real disk", () => {
	it("should keep the idle plugin that this run is about to use", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const { installAsync, plugins, usage } = createPluginHost(onTestFinished);
		const { key } = await installAsync();
		const fileName = `JestRobloxRunner.cli-${key}.rbxm`;
		const plugin = path.join(plugins, fileName);
		const mark = path.join(usage, fileName);
		makeIdle(plugin);
		makeIdle(mark);

		await installAsync(sweepingAfterExistsCheck({ mark, plugin }));

		expect(fs.existsSync(plugin)).toBeTrue();
	});

	it("should install when an old plugin disappears during the sweep", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const { installAsync, plugins } = createPluginHost(onTestFinished);
		const old = path.join(plugins, OTHER_PLUGIN);
		fs.writeFileSync(old, "");

		const { key } = await installAsync(removingBeforeStat(old));

		expect(fs.readdirSync(plugins)).toStrictEqual([`JestRobloxRunner.cli-${key}.rbxm`]);
	});
});
