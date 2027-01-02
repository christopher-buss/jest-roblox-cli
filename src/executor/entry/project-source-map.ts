import process from "node:process";

import type { ResolvedConfig } from "../../config/resolved/resolved-config.ts";
import { errorMessage } from "../../errors/error-message.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import { resolveFromDirectory } from "../../paths/normalize-windows-path.ts";
import { createSourceMapper, type SourceMapper } from "../../source-mapper/index.ts";
import type { TsconfigMapping } from "../../tsconfig/tsconfig-mappings.ts";
import type { JestResult } from "../../types/jest-result-types.ts";
import { readProjectRojo } from "./project-rojo.ts";

export interface ProjectSourceMap {
	rojoDirectory: string;
	sourceMapper: SourceMapper;
}

export function buildProjectSourceMap({
	config,
	fileSystem,
	tsconfigMappings,
}: {
	config: ResolvedConfig;
	fileSystem: FileSystem;
	tsconfigMappings: ReadonlyArray<TsconfigMapping>;
}): ProjectSourceMap | undefined {
	const read = readProjectRojo(config, fileSystem);
	if (read.kind === "missing") {
		return undefined;
	}

	if (read.kind === "failed") {
		process.stderr.write(
			`Warning: Cannot map sources - ${read.projectPath}: ${errorMessage(read.error)}\n`,
		);
		return undefined;
	}

	const { project, rojoDirectory } = read;
	return {
		rojoDirectory,
		sourceMapper: createSourceMapper({
			fileSystem,
			mappings: tsconfigMappings,
			rojoProject: project,
			rootDirectory: rojoDirectory,
		}),
	};
}

export function resolveTestFilePaths(
	result: JestResult,
	sourceMap: ProjectSourceMap | undefined,
): void {
	if (sourceMap === undefined) {
		return;
	}

	const { rojoDirectory, sourceMapper } = sourceMap;
	for (const file of result.testResults) {
		const resolved = sourceMapper.resolveTestFilePath(file.testFilePath);
		if (resolved !== undefined) {
			file.testFilePath = resolveFromDirectory(rojoDirectory, resolved);
		}
	}
}
