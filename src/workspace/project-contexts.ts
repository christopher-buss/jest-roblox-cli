import * as path from "node:path";

import { buildImplicitProject } from "../config/projects/implicit-project.ts";
import type { ResolvedProjectConfig } from "../config/projects/projects.ts";
import { resolveAllProjects } from "../config/projects/projects.ts";
import type { ResolvedConfig } from "../config/resolved/resolved-config.ts";
import {
	resolveAllSetupFilePaths,
	type SetupResolverFactory,
} from "../config/setup/setup-resolver.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import type { ChildProcessRunner } from "../process/child-process.ts";
import type { WorkspacePackageDescriptor } from "../shadow/roots/workspace-roots.ts";
import type { TsconfigReader } from "../tsconfig/tsconfig-mappings.ts";
import type { LoadedPackage } from "./packages/loader.ts";
import type { PackageInfo } from "./packages/resolver.ts";
import { loadPackageRojoTree } from "./packages/rojo-tree.ts";

export interface PackageContext {
	cacheRoot: string;
	descriptor: WorkspacePackageDescriptor;
	info: PackageInfo;
	pkgConfig: ResolvedConfig;
	projects: Array<ResolvedProjectConfig>;
}

interface PackageReaders {
	childProcess: ChildProcessRunner;
	createSetupResolver: SetupResolverFactory;
	fileSystem: FileSystem;
	tsconfigReader: TsconfigReader;
}

export async function resolvePackageContextsAsync({
	cacheDirectory,
	childProcess,
	createSetupResolver,
	fileSystem,
	loaded,
	tsconfigReader,
}: {
	cacheDirectory: string;
	childProcess: ChildProcessRunner;
	createSetupResolver: SetupResolverFactory;
	fileSystem: FileSystem;
	loaded: Array<LoadedPackage>;
	tsconfigReader: TsconfigReader;
}): Promise<Array<PackageContext>> {
	const contexts: Array<PackageContext> = [];
	const readers = {
		childProcess,
		createSetupResolver,
		fileSystem,
		tsconfigReader,
	} satisfies PackageReaders;

	for (const entry of loaded) {
		const projects = await resolvePackageProjectsAsync(entry, readers);
		contexts.push({
			cacheRoot: path.join(cacheDirectory, entry.info.name),
			descriptor: entry.descriptor,
			info: entry.info,
			pkgConfig: entry.pkgConfig,
			projects,
		});
	}

	return contexts;
}

async function resolveConfiguredProjectsAsync(
	{ descriptor, info, pkgConfig }: LoadedPackage,
	{ childProcess, fileSystem, tsconfigReader }: PackageReaders,
): Promise<Array<ResolvedProjectConfig>> {
	const rojoTree = loadPackageRojoTree({ fileSystem, ...descriptor });
	return pkgConfig.projects === undefined || pkgConfig.projects.length === 0
		? [
				buildImplicitProject({
					config: { ...pkgConfig, rojoProject: descriptor.rojoProjectPath },
					fileSystem,
					rojoTree,
					tsconfigReader,
				}),
			]
		: resolveAllProjects({
				childProcess,
				cwd: info.packageDirectory,
				entries: pkgConfig.projects,
				fileSystem,
				rojoTree,
				rootConfig: pkgConfig,
				tsconfigReader,
			});
}

async function resolvePackageProjectsAsync(
	{ descriptor, info, pkgConfig }: LoadedPackage,
	readers: PackageReaders,
): Promise<Array<ResolvedProjectConfig>> {
	const projects = await resolveConfiguredProjectsAsync({ descriptor, info, pkgConfig }, readers);

	const source = {
		configDirectory: info.packageDirectory,
		rojoConfigPath: descriptor.rojoProjectPath,
	};
	resolveAllSetupFilePaths({
		configs: projects.map((project) => project.config),
		createSetupResolver: readers.createSetupResolver,
		readers: { fileSystem: readers.fileSystem, tsconfigReader: readers.tsconfigReader },
		sourceOf: () => source,
	});
	return projects;
}
