/// <reference path="./runner-plugin-sources.d.ts" />
import { parseRojoProject } from "@isentinel/rojo-utils";

import * as path from "node:path";
import runnerPluginSources from "virtual:runner-plugin-sources";

import { atomicWrite } from "../../../file-system/atomic-write.ts";
import type { FileSystem } from "../../../file-system/file-system.ts";
import { hashString } from "../../../file-system/hash.ts";
import type { ChildProcessRunner } from "../../../process/child-process.ts";
import { PLUGIN_KEY_MODULE, PLUGIN_VERSION_MODULE } from "../../../protocol/backends/studio.ts";
import { buildWithRojoAsync } from "../../../staging/place/rojo-builder.ts";
import { VERSION } from "../../../version.ts";
import { checkPluginsAccessAsync } from "../directory-access.ts";
import type { UserDirectoryOptions } from "../discovery.ts";
import { discoverUserDirectories } from "../discovery.ts";

export interface ManagedPluginInstall {
	readonly key: string;
	readonly describeFolder?: (now?: number) => string;
	readonly manualPlugins: ReadonlyArray<string>;
}

export interface RunnerPluginInstallOptions extends UserDirectoryOptions {
	readonly childProcess: ChildProcessRunner;
	readonly fileSystem: FileSystem;
	readonly now?: number | undefined;
	readonly sources?: ReadonlyArray<RunnerPluginSource> | undefined;
	readonly version?: string | undefined;
	readonly workDirectory: string;
}

type RunnerPluginSource = (typeof runnerPluginSources)[number];

interface ManagedPluginOptions {
	readonly buildAsync: (projectPath: string, outputPath: string) => Promise<void>;
	readonly fileSystem: FileSystem;
	readonly now: number;
	readonly pluginsDirectory: string;
	readonly sources: ReadonlyArray<RunnerPluginSource>;
	readonly stagingDirectory: string;
	readonly usageDirectory: string;
	readonly version: string;
}

const PLUGIN_DIRECTORY = "plugin";
const MANUAL_PROJECT_FILE = "plugin/plugin.project.json";
const MANAGED_PROJECT_FILE = "plugin/managed.project.json";
const KEY_MODULE = `src/${PLUGIN_KEY_MODULE}.luau`;
const VERSION_MODULE = `src/${PLUGIN_VERSION_MODULE}.luau`;
const BUILD_OUTPUT = "JestRobloxRunner.rbxm";
const KEY_HASH_LENGTH = 8;
const MANAGED_PREFIX = "JestRobloxRunner.cli-";
const MANAGED_SUFFIX = ".rbxm";
const JEST_PLUGIN_PATTERN = /jest.*\.rbxmx?$/i;
const MANAGED_GENERATION = 2;
const GENERATION_PATTERN = /^g(\d+)-/;

const IDLE_SWEEP_MS = 24 * 60 * 60 * 1000;

export async function installRunnerPluginAsync({
	childProcess,
	fileSystem,
	now = Date.now(),
	platform,
	sources = runnerPluginSources,
	version = VERSION,
	workDirectory,
	...discovery
}: RunnerPluginInstallOptions): Promise<ManagedPluginInstall | undefined> {
	const directories = discoverUserDirectories({ ...discovery, platform });
	if (directories === undefined) {
		return undefined;
	}

	if (platform === "darwin") {
		await checkPluginsAccessAsync({ childProcess, directory: directories.plugins });
	}

	return installManagedPluginAsync({
		buildAsync: async (projectPath, outputPath) => {
			return buildWithRojoAsync({ childProcess, outputPath, projectPath });
		},
		fileSystem,
		now,
		pluginsDirectory: directories.plugins,
		sources,
		stagingDirectory: path.join(workDirectory, "plugin"),
		usageDirectory: path.join(directories.state, "managed-plugins"),
		version,
	});
}

function managedPluginFileName(key: string): string {
	return `${MANAGED_PREFIX}${key}${MANAGED_SUFFIX}`;
}

function pluginKey({
	project,
	sources,
	version,
}: Pick<ManagedPluginOptions, "sources" | "version"> & { project: string }): string {
	const digest = hashString(
		JSON.stringify([project, sources.map(({ path: file, text }) => [file, text])]),
	);
	return `g${MANAGED_GENERATION.toString()}-${version}-${digest.slice(0, KEY_HASH_LENGTH)}`;
}

function managedProject(sources: ReadonlyArray<RunnerPluginSource>): string {
	const manual = sources.find((source) => source.path === MANUAL_PROJECT_FILE);
	if (manual === undefined) {
		throw new Error(`runner plugin sources carry no ${MANUAL_PROJECT_FILE}`);
	}

	const { name, tree } = parseRojoProject(manual.text, MANUAL_PROJECT_FILE);
	const { $path: _editModeClient, ...children } = tree;
	return JSON.stringify({
		name,
		tree: {
			...children,
			"$className": "Folder",
			[PLUGIN_KEY_MODULE]: { $path: KEY_MODULE },
			[PLUGIN_VERSION_MODULE]: { $path: VERSION_MODULE },
			"test-in-run-mode": { $path: "src/test-in-run-mode.server.luau" },
		},
	});
}

function luauStringModule(value: string): string {
	return `--!strict\nreturn ${JSON.stringify(value)}\n`;
}

async function buildManagedPluginAsync(
	{ buildAsync, fileSystem, sources, stagingDirectory, version }: ManagedPluginOptions,
	{ key, project, target }: { key: string; project: string; target: string },
): Promise<void> {
	fileSystem.rmSync(stagingDirectory, { force: true, recursive: true });
	const generated = [
		...sources,
		{ path: MANAGED_PROJECT_FILE, text: project },
		{ path: `${PLUGIN_DIRECTORY}/${KEY_MODULE}`, text: luauStringModule(key) },
		{ path: `${PLUGIN_DIRECTORY}/${VERSION_MODULE}`, text: luauStringModule(version) },
	];
	for (const source of generated) {
		const file = path.join(stagingDirectory, source.path);
		fileSystem.mkdirSync(path.dirname(file), { recursive: true });
		fileSystem.writeFileSync(file, source.text);
	}

	const output = path.join(stagingDirectory, BUILD_OUTPUT);
	await buildAsync(path.join(stagingDirectory, MANAGED_PROJECT_FILE), output);
	// A Studio may have loaded a copy another run published; do not reload it.
	if (fileSystem.existsSync(target)) {
		return;
	}

	atomicWrite({ contents: fileSystem.readFileSync(output), fileSystem, targetPath: target });
}

function markUsed(
	{ fileSystem, now, usageDirectory }: ManagedPluginOptions,
	fileName: string,
): void {
	const mark = path.join(usageDirectory, fileName);
	fileSystem.mkdirSync(usageDirectory, { recursive: true });
	fileSystem.writeFileSync(mark, "");
	const usedAt = new Date(now);
	fileSystem.utimesSync(mark, usedAt, usedAt);
}

function isManagedPlugin(entry: string): boolean {
	return entry.startsWith(MANAGED_PREFIX) && entry.endsWith(MANAGED_SUFFIX);
}

function managedGeneration(entry: string): number {
	const match = GENERATION_PATTERN.exec(entry.slice(MANAGED_PREFIX.length));
	return match === null ? 1 : Number(match[1]);
}

function sweepStaleManagedPlugins({
	fileSystem,
	now,
	pluginsDirectory,
	usageDirectory,
}: ManagedPluginOptions): void {
	for (const entry of fileSystem.readdirSync(pluginsDirectory)) {
		if (!isManagedPlugin(entry)) {
			continue;
		}

		const file = path.join(pluginsDirectory, entry);
		const mark = path.join(usageDirectory, entry);
		const usedAt =
			fileSystem.statSync(mark, { throwIfNoEntry: false }) ??
			fileSystem.statSync(file, { throwIfNoEntry: false });
		if (
			usedAt !== undefined &&
			(managedGeneration(entry) < MANAGED_GENERATION || now - usedAt.mtimeMs > IDLE_SWEEP_MS)
		) {
			fileSystem.rmSync(file, { force: true });
		}
	}

	for (const entry of fileSystem.readdirSync(usageDirectory)) {
		const mark = path.join(usageDirectory, entry);
		const usedAt = fileSystem.statSync(mark, { throwIfNoEntry: false });
		if (usedAt !== undefined && now - usedAt.mtimeMs > IDLE_SWEEP_MS) {
			fileSystem.rmSync(mark, { force: true });
		}
	}
}

function listManualPlugins({ fileSystem, pluginsDirectory }: ManagedPluginOptions): Array<string> {
	return fileSystem.readdirSync(pluginsDirectory).filter((entry) => {
		return !isManagedPlugin(entry) && JEST_PLUGIN_PATTERN.test(entry);
	});
}

function describeAge(
	file: string,
	{ fileSystem, now }: Pick<ManagedPluginOptions, "fileSystem" | "now">,
): string | undefined {
	try {
		const stats = fileSystem.statSync(file, { throwIfNoEntry: false });
		return stats && `${Math.round((now - stats.mtimeMs) / 1000).toString()} s old`;
	} catch {
		return "age not known";
	}
}

function describeManagedPlugins(
	{ fileSystem, pluginsDirectory }: ManagedPluginOptions,
	{ key, now }: { readonly key: string; readonly now: number },
): string {
	const folder = "The plugins folder that this run installed into";
	let entries: Array<string>;
	try {
		entries = fileSystem.readdirSync(pluginsDirectory).filter(isManagedPlugin).toSorted();
	} catch {
		return `${folder} cannot be read.`;
	}

	const ages = new Map<string, string>();
	for (const entry of entries) {
		const age = describeAge(path.join(pluginsDirectory, entry), { fileSystem, now });
		if (age !== undefined) {
			ages.set(entry.slice(MANAGED_PREFIX.length, -MANAGED_SUFFIX.length), age);
		}
	}

	const verb = ages.has(key) ? "holds" : "does not hold";
	const plugins = Array.from(ages, ([pluginName, age]) => `${pluginName} (${age})`);
	return [
		`${folder} ${verb} the plugin asked for.`,
		`Its managed plugins: ${plugins.length === 0 ? "none" : plugins.join(", ")}.`,
		"A managed copy that is not in this list was deleted during the run or came from another folder.",
		"If Studio loads plugins from another folder, set `pluginsDirectory` to it.",
	].join(" ");
}

async function installManagedPluginAsync(
	options: ManagedPluginOptions,
): Promise<ManagedPluginInstall> {
	const project = managedProject(options.sources);
	const key = pluginKey({ project, sources: options.sources, version: options.version });
	const fileName = managedPluginFileName(key);
	const target = path.join(options.pluginsDirectory, fileName);
	markUsed(options, fileName);
	if (!options.fileSystem.existsSync(target)) {
		await buildManagedPluginAsync(options, { key, project, target });
	}

	sweepStaleManagedPlugins(options);
	return {
		key,
		describeFolder: (now = Date.now()) => describeManagedPlugins(options, { key, now }),
		manualPlugins: listManualPlugins(options),
	};
}
