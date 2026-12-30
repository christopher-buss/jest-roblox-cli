import type { MemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import * as path from "node:path";

import type { ConfigFileSeams } from "#src/config/load/file-loader.ts";

type ImportScript = NonNullable<ConfigFileSeams["importScript"]>;
type ConfigValue = Awaited<ReturnType<ImportScript>>;

interface ConfigFixture extends Pick<MemoryFileSystem, "fileSystem"> {
	importScript: ImportScript;
	rootDirectory: string;
}

export function createConfigFixture(
	layers: Record<string, ConfigValue | Error> = {},
): ConfigFixture {
	const rootDirectory = path.resolve("config-fixture");
	const files = new Map(
		Object.entries(layers).map(([name, config]) => [path.resolve(rootDirectory, name), config]),
	);
	const { fileSystem } = createMemoryFileSystem(
		Object.fromEntries(Array.from(files.keys(), (file) => [file, "{}"])),
	);
	async function importScriptAsync(file: string): Promise<ConfigValue> {
		const config = await Promise.resolve(files.get(file));
		if (config instanceof Error) {
			throw config;
		}

		return config;
	}

	return { fileSystem, importScript: importScriptAsync, rootDirectory };
}
