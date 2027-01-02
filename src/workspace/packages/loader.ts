import type { PackageConfig, PackageConfigLoader } from "../../config/load/loader.ts";
import { mergeCliWithConfig } from "../../config/merge/merge.ts";
import { requireRojoProject, resolveRojoProject } from "../../config/projects/rojo-project.ts";
import type { CliOptions, ResolvedConfig } from "../../config/resolved/resolved-config.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import type { ChildProcessRunner } from "../../process/child-process.ts";
import type { WorkspacePackageDescriptor } from "../../shadow/roots/workspace-roots.ts";
import type { TimingCollector } from "../../timing/orchestration-collector.ts";
import type { PackageInfo } from "./resolver.ts";

const ROJO_PROJECT_DEFAULT = "test.project.json";

export interface LoadedPackage {
	descriptor: WorkspacePackageDescriptor;
	info: PackageInfo;
	pkgConfig: ResolvedConfig;
}

export interface WorkspacePackage {
	config: PackageConfig;
	info: PackageInfo;
}

export interface LoadPackageConfigsOptions {
	childProcess: ChildProcessRunner;
	fileSystem: FileSystem;
	loadPackageConfig: PackageConfigLoader;
	packageInfos: Array<PackageInfo>;
	timing: TimingCollector;
}

export async function loadPackageConfigsAsync({
	childProcess,
	fileSystem,
	loadPackageConfig,
	packageInfos,
	timing,
}: LoadPackageConfigsOptions): Promise<Array<WorkspacePackage>> {
	return timing.profileAsync("loadPackages", async () => {
		const packages: Array<WorkspacePackage> = [];
		for (const info of packageInfos) {
			const config = await timing.profileAsync(`load-config:${info.name}`, async () => {
				return loadPackageConfig({ childProcess, cwd: info.packageDirectory, fileSystem });
			});
			packages.push({ config, info });
		}

		return packages;
	});
}

export function loadWorkspacePackages({
	cli,
	fileSystem,
	packages,
}: {
	cli: CliOptions;
	fileSystem: FileSystem;
	packages: Array<WorkspacePackage>;
}): Array<LoadedPackage> {
	return packages.map(({ config, info }) => {
		const merged = mergeCliWithConfig(cli, config.resolved);
		const packageConfig = {
			...merged,
			rojoProject: resolveRojoProject({
				config: { rojoProject: merged.rojoProject, rootDir: info.packageDirectory },
				defaultFile: ROJO_PROJECT_DEFAULT,
				fileSystem,
			}),
		};
		return {
			descriptor: buildPackageDescriptor(info, packageConfig),
			info,
			pkgConfig: packageConfig,
		};
	});
}

function buildPackageDescriptor(
	info: PackageInfo,
	packageConfig: ResolvedConfig,
): WorkspacePackageDescriptor {
	return {
		name: info.name,
		luauRoots: packageConfig.luauRoots,
		packageDirectory: info.packageDirectory,
		rojoProjectPath: requireRojoProject(packageConfig),
	};
}
