import { type } from "arktype";
import * as path from "node:path";

import type { FileSystem } from "../file-system/file-system.ts";
import { gameOutputEntriesSchema, type GameOutputEntry } from "../protocol/game-output.ts";

export interface PackageGameOutput {
	entries: Array<GameOutputEntry>;
	package?: string;
	project: string;
	scope?: "batch";
}

export interface GameOutputSource {
	package?: string;
	project: string;
	raw: string | undefined;
}

const BATCH_PROJECT_LABEL = "(all projects)";

export interface WriteGameOutputOptions {
	readonly entries: Array<GameOutputEntry>;
	readonly filePath: string;
	readonly fileSystem: FileSystem;
}

export interface WriteGroupedGameOutputOptions {
	readonly filePath: string;
	readonly fileSystem: FileSystem;
	readonly groups: Array<PackageGameOutput>;
}

export function formatGameOutputNotice(filePath: string, entryCount: number): string {
	if (entryCount === 0) {
		return "";
	}

	return `Game output (${String(entryCount)} entries) written to ${filePath}`;
}

export function parseGameOutput(raw: string | undefined): Array<GameOutputEntry> {
	if (raw === undefined || raw === "") {
		return [];
	}

	const parsed = gameOutputEntriesSchema(JSON.parse(raw));
	if (parsed instanceof type.errors) {
		return [];
	}

	return parsed;
}

export function writeGameOutput({ entries, filePath, fileSystem }: WriteGameOutputOptions): void {
	writeJsonFile({ filePath, fileSystem, value: entries });
}

export function buildGroupedGameOutput(
	sources: ReadonlyArray<GameOutputSource>,
): Array<PackageGameOutput> {
	return sources.map((source) => {
		const group: PackageGameOutput = {
			entries: parseGameOutput(source.raw),
			project: source.project,
		};

		if (source.package !== undefined) {
			group.package = source.package;
		}

		return group;
	});
}

export function buildBatchGameOutput(raw: string | undefined): Array<PackageGameOutput> {
	return [{ entries: parseGameOutput(raw), project: BATCH_PROJECT_LABEL, scope: "batch" }];
}

export function writeGroupedGameOutput({
	filePath,
	fileSystem,
	groups,
}: WriteGroupedGameOutputOptions): void {
	writeJsonFile({ filePath, fileSystem, value: groups });
}

export function countGroupedEntries(groups: ReadonlyArray<PackageGameOutput>): number {
	return groups.reduce((total, group) => total + group.entries.length, 0);
}

function writeJsonFile({
	filePath,
	fileSystem,
	value,
}: {
	readonly filePath: string;
	readonly fileSystem: FileSystem;
	readonly value: Array<GameOutputEntry> | Array<PackageGameOutput>;
}): void {
	const absolutePath = path.resolve(filePath);
	const directoryPath = path.dirname(absolutePath);

	fileSystem.mkdirSync(directoryPath, { recursive: true });

	fileSystem.writeFileSync(absolutePath, JSON.stringify(value, null, 2));
}
