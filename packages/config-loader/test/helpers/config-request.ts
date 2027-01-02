import { createMemoryFileSystem, type MemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import assert from "node:assert/strict";
import type { execFile } from "node:child_process";
import path from "node:path";

const ROOT = path.resolve("/project");

interface Fixture<T> {
	readonly files?: Record<string, string>;
	readonly packages?: Record<string, string>;
	readonly scripts?: Record<string, T>;
}

interface MemoryConfigRequest<T> {
	readonly cwd: string;
	readonly environment: Record<string, never>;
	readonly ports: {
		readonly childProcess: { execFile: typeof execFile };
		readonly fileSystem: MemoryFileSystem["fileSystem"];
		readonly importScript: (file: string) => Promise<T>;
		readonly resolvePackage: (entry: string) => string | undefined;
		readonly temporaryDirectory: string;
	};
}

export function memoryConfigRequest<T>({
	files = {},
	packages = {},
	scripts = {},
}: Fixture<T>): MemoryConfigRequest<T> {
	const exports = new Map<string, Promise<T>>();
	for (const [file, value] of Object.entries(scripts)) {
		exports.set(path.join(ROOT, file), Promise.resolve(value));
	}

	return {
		cwd: ROOT,
		environment: {},
		ports: {
			childProcess: fromAny({
				execFile: () => {
					throw new Error("lute should not run");
				},
			}),
			fileSystem: createConfigFileSystem({ files, scripts }),
			importScript: async (file) => {
				const exported = exports.get(file);
				assert(exported !== undefined, `No script export registered for ${file}`);
				return exported;
			},
			resolvePackage: (entry) => {
				const target = packages[entry];
				return target === undefined ? undefined : path.resolve(ROOT, target);
			},
			temporaryDirectory: ROOT,
		},
	};
}

function createConfigFileSystem<T>({
	files,
	scripts,
}: Required<Pick<Fixture<T>, "files" | "scripts">>): MemoryFileSystem["fileSystem"] {
	const seeded = { [path.join(ROOT, ".keep")]: "" };
	for (const file of Object.keys(scripts)) {
		seeded[path.join(ROOT, file)] = "";
	}

	for (const [file, contents] of Object.entries(files)) {
		seeded[path.join(ROOT, file)] = contents;
	}

	return createMemoryFileSystem(seeded).fileSystem;
}
