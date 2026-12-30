import { RojoResolver } from "@isentinel/rojo-utils";

import * as path from "node:path";

import type { FileSystem } from "../../file-system/file-system.ts";
import { isTsSource } from "../../test-files/extensions.ts";
import type { TsconfigReader } from "../../tsconfig/tsconfig-mappings.ts";
import { resolveAllTsconfigMappings, toOutputStems } from "../../tsconfig/tsconfig-mappings.ts";
import type { ResolvedConfig } from "../resolved/resolved-config.ts";
import { resolvePackageEntry } from "./package-entry.ts";

export type SetupResolverReaders = Pick<SetupResolverOptions, "fileSystem" | "tsconfigReader">;

export type SetupResolverFactory = typeof createSetupResolver;

export interface SetupFileSource {
	configDirectory: string;
	rojoConfigPath: string;
}

/** Resolvers keyed by the rojo project file they were built from. */
type RojoResolverCache = Map<string, RojoResolver>;

/** Inputs for `createSetupResolver`. */
interface SetupResolverOptions {
	/** Resolvers reused across calls; omit to build one per call. */
	cache?: RojoResolverCache | undefined;
	/** Directory relative setup paths and package specifiers resolve from. */
	configDirectory: string;
	/** Builds the resolver for a rojo project file. */
	createResolver?: typeof RojoResolver.fromPath;
	/** Reads the Rojo project, package manifests and tsconfig files. */
	fileSystem: FileSystem;
	/** Rojo project file that maps setup paths to Instances. */
	rojoConfigPath: string;
	/** Reads the tsconfig files that map TypeScript sources to Luau output. */
	tsconfigReader: TsconfigReader;
}

/**
 * Build a resolver that maps a setup file entry to its Roblox Instance path.
 * An entry is a package specifier, a relative TypeScript source path mapped to
 * its Luau output through the tsconfig files of the config directory, or a
 * relative Luau output path.
 *
 * @param options - Config directory, Rojo project and seams.
 * @returns A function that gives the `/`-joined Instance path of an entry. It
 *   throws when the Rojo tree has no path for the entry.
 */
export function createSetupResolver({
	cache,
	configDirectory,
	createResolver = RojoResolver.fromPath.bind(RojoResolver),
	fileSystem,
	rojoConfigPath,
	tsconfigReader,
}: SetupResolverOptions): (input: string) => string {
	const rojoResolver = resolveRojo({ cache, createResolver, fileSystem, rojoConfigPath });

	return (input): string => {
		const candidates = isRelativePath(input)
			? relativeCandidates({ configDirectory, fileSystem, input, tsconfigReader })
			: resolvePackageEntry({ configDirectory, fileSystem, specifier: input });

		for (const candidate of candidates) {
			const rbxPath = rojoResolver.getRbxPathFromFilePath(candidate);
			if (rbxPath !== undefined) {
				return rbxPath.join("/");
			}
		}

		throw new Error(
			`No matching path found in rojo project tree for "${input}" (resolved to: ${candidates.join(", ")})`,
		);
	};
}

export function resolveAllSetupFilePaths({
	configs,
	createSetupResolver: createResolver,
	readers,
	sourceOf,
}: {
	configs: ReadonlyArray<ResolvedConfig>;
	createSetupResolver: SetupResolverFactory;
	readers: SetupResolverReaders;
	sourceOf: (config: ResolvedConfig) => SetupFileSource;
}): void {
	const resolvers = new Map<string, (input: string) => string>();
	const cache = createRojoResolverCache();

	for (const config of configs) {
		if (config.setupFiles === undefined && config.setupFilesAfterEnv === undefined) {
			continue;
		}

		const source = sourceOf(config);
		const key = JSON.stringify([source.configDirectory, source.rojoConfigPath]);
		let resolve = resolvers.get(key);
		if (resolve === undefined) {
			resolve = createResolver({ cache, ...readers, ...source });
			resolvers.set(key, resolve);
		}

		applySetupResolver(config, resolve);
	}
}

function resolveRojo({
	cache,
	createResolver,
	fileSystem,
	rojoConfigPath,
}: {
	readonly cache: RojoResolverCache | undefined;
	readonly createResolver: typeof RojoResolver.fromPath;
	readonly fileSystem: FileSystem;
	readonly rojoConfigPath: string;
}): RojoResolver {
	const cached = cache?.get(rojoConfigPath);
	if (cached !== undefined) {
		return cached;
	}

	const resolver = createResolver(rojoConfigPath, fileSystem);
	cache?.set(rojoConfigPath, resolver);
	return resolver;
}

function isRelativePath(input: string): boolean {
	return input.startsWith("./") || input.startsWith("../");
}

function relativeCandidates({
	configDirectory,
	fileSystem,
	input,
	tsconfigReader,
}: SetupResolverReaders & { configDirectory: string; input: string }): Array<string> {
	if (!isTsSource(input)) {
		return [path.resolve(configDirectory, input)];
	}

	const mappings = resolveAllTsconfigMappings({
		fileSystem,
		projectRoot: configDirectory,
		tsconfigReader,
	});
	const outputs = toOutputStems({ mappings, projectRoot: configDirectory, sourceFile: input });
	if (outputs.length === 0) {
		throw new Error(`No tsconfig rootDir contains the setup file "${input}".`);
	}

	return outputs.map((output) => path.resolve(configDirectory, `${output}.luau`));
}

function createRojoResolverCache(): RojoResolverCache {
	return new Map<string, RojoResolver>();
}

function applySetupResolver(
	config: Pick<ResolvedConfig, "setupFiles" | "setupFilesAfterEnv">,
	resolve: (input: string) => string,
): void {
	if (config.setupFiles !== undefined) {
		config.setupFiles = config.setupFiles.map(resolve);
	}

	if (config.setupFilesAfterEnv !== undefined) {
		config.setupFilesAfterEnv = config.setupFilesAfterEnv.map(resolve);
	}
}
