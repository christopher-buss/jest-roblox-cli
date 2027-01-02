import { CONFIG_EXTENSIONS, type ConfigRecord } from "@isentinel/config-loader";

import { type } from "arktype";
import * as path from "node:path";

import { errorMessage } from "../../errors/error-message.ts";
import type { TsconfigDirectories, TsconfigReader } from "../../tsconfig/tsconfig-mappings.ts";
import {
	nodeTsconfigReader,
	resolveTsconfigDirectories,
} from "../../tsconfig/tsconfig-mappings.ts";
import type { ProjectConfigFile } from "../config-types.ts";
import { projectConfigFileSchema, projectConfigLayerSchema } from "../load/config-validation.ts";
import { type ConfigFileSeams, loadConfigFileAsync } from "../load/file-loader.ts";

const TS_OR_LUAU_EXTENSION = /\.(tsx?|luau?)$/;
const CONFIG_FILE_EXTENSIONS: ReadonlySet<string> = new Set(
	CONFIG_EXTENSIONS.map((extension) => `.${extension}`),
);

/** Collaborators a project config load reaches, all optional. */
export interface ProjectConfigInput extends ConfigFileSeams {
	/** How the `outDir`/`rootDir` a project compiles to are resolved. */
	resolveTsconfigDirectories?: typeof resolveTsconfigDirectories;
	/** How a project's tsconfig is located. Defaults to the real reader. */
	tsconfigReader?: TsconfigReader;
}

interface LoadedProjectConfig {
	readonly config: unknown;
	readonly file: string;
}

export async function loadProjectConfigFile({
	cwd,
	filePath,
	input = {},
}: {
	readonly cwd: string;
	readonly filePath: string;
	readonly input?: ProjectConfigInput | undefined;
}): Promise<ProjectConfigFile> {
	const isFolder = !CONFIG_FILE_EXTENSIONS.has(path.extname(filePath));
	const loaded = await loadProjectLayersAsync({ cwd, filePath, input, isFolder });
	const config = parseProjectConfigFile(loaded.config, filePath);

	const name =
		typeof config.displayName === "string" ? config.displayName : config.displayName.name;

	if (name === "") {
		throw new Error(`Project config file "${filePath}" must have a displayName`);
	}

	const configDirectory = isFolder ? filePath : path.posix.dirname(filePath);
	if (path.extname(loaded.file) === ".luau") {
		return { ...config, include: config.include ?? luauInclude(config, configDirectory) };
	}

	const settled = { resolveTsconfigDirectories, tsconfigReader: nodeTsconfigReader, ...input };
	const tsconfig = settled.resolveTsconfigDirectories(cwd, settled.tsconfigReader);
	deriveIncludeFromTestMatch({ ...tsconfig, config, configDirectory });

	return config;
}

function unwrapTestBlock(layer: ConfigRecord): ConfigRecord {
	const { test, ...rest } = layer;
	if (typeof test !== "object" || test === null || Array.isArray(test)) {
		return layer;
	}

	return Object.keys(rest).length === 0 ? test : layer;
}

async function loadProjectLayersAsync({
	cwd,
	filePath,
	input,
	isFolder,
}: {
	readonly cwd: string;
	readonly filePath: string;
	readonly input: ProjectConfigInput;
	readonly isFolder: boolean;
}): Promise<LoadedProjectConfig> {
	let loaded;
	try {
		loaded = await loadConfigFileAsync(
			{ name: "jest", prepare: unwrapTestBlock, schema: projectConfigLayerSchema },
			{
				configFile: isFolder ? undefined : filePath,
				cwd: isFolder ? path.resolve(cwd, filePath) : cwd,
				seams: input,
			},
		);
	} catch (err) {
		throw new Error(`Failed to load project config file ${filePath}: ${errorMessage(err)}`, {
			cause: err,
		});
	}

	if (loaded === undefined) {
		throw new Error(
			`Failed to load project config file ${filePath}: no jest.config file in ${path.resolve(cwd, filePath)}`,
		);
	}

	return loaded;
}

function parseProjectConfigFile(raw: unknown, filePath: string): ProjectConfigFile {
	const result = projectConfigFileSchema(raw);
	if (result instanceof type.errors) {
		throw new Error(`Invalid project config file "${filePath}": ${result.summary}`);
	}

	return result;
}

function luauInclude({ testMatch }: ProjectConfigFile, configDirectory: string): Array<string> {
	return testMatch !== undefined
		? testMatch.map((pattern) => path.posix.join(configDirectory, `${pattern}.luau`))
		: [path.posix.join(configDirectory, "**/*.spec.luau")];
}

function deriveIncludeFromTestMatch({
	config,
	configDirectory,
	outDir,
	rootDir,
}: TsconfigDirectories & {
	readonly config: ProjectConfigFile;
	readonly configDirectory: string;
}): void {
	if (config.include !== undefined || !Array.isArray(config.testMatch)) {
		return;
	}

	config.include = config.testMatch.flatMap((pattern) => {
		const withExtensions = TS_OR_LUAU_EXTENSION.test(pattern)
			? [pattern]
			: [`${pattern}.ts`, `${pattern}.tsx`];

		return withExtensions.map((extension) => path.posix.join(configDirectory, extension));
	});

	if (rootDir === undefined || outDir === undefined || config.outDir !== undefined) {
		return;
	}

	const rootPrefix = `${rootDir}/`;
	if (configDirectory.startsWith(rootPrefix)) {
		config.outDir = `${outDir}/${configDirectory.slice(rootPrefix.length)}`;
	}
}
