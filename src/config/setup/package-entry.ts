import { scope, type } from "arktype";
import assert from "node:assert/strict";
import * as path from "node:path";
import { type PathConditions, resolveExports } from "resolve-pkg-maps";

import type { FileSystem } from "../../file-system/file-system.ts";

interface PackageEntryOptions {
	configDirectory: string;
	fileSystem: FileSystem;
	specifier: string;
}

const manifestSchema = scope({
	conditions: "string | conditionsMap | (string | conditionsMap)[]",
	conditionsMap: { "[string]": "conditions | null" },
	manifest: { "+": "ignore", "exports?": "conditions", "main?": "string" },
}).export().manifest;

type PackageManifest = typeof manifestSchema.infer;

const RUNTIME_CONDITIONS = ["node", "require", "import"];
const LUAU_EXTENSIONS = ["", ".luau", ".lua"];
const INIT_FILES = ["init.luau", "init.lua"];

export function resolvePackageEntry({
	configDirectory,
	fileSystem,
	specifier,
}: PackageEntryOptions): Array<string> {
	const segments = specifier.split("/");
	const nameLength = specifier.startsWith("@") ? 2 : 1;
	const name = segments.slice(0, nameLength).join("/");
	const subpath = segments.slice(nameLength).join("/");
	const linkedDirectory = findPackageDirectory({ name, configDirectory, fileSystem, specifier });
	const manifest = readManifest(fileSystem, path.join(linkedDirectory, "package.json"));
	const entry =
		manifest.exports === undefined
			? probeEntry({ directory: linkedDirectory, fileSystem, manifest, specifier, subpath })
			: exportedEntry({ exports: manifest.exports, specifier, subpath });
	const realDirectory = fileSystem.realpathSync(linkedDirectory);

	return [...new Set([path.join(linkedDirectory, entry), path.join(realDirectory, entry)])];
}

function findPackageDirectory({
	name,
	configDirectory,
	fileSystem,
	specifier,
}: {
	configDirectory: string;
	fileSystem: FileSystem;
	name: string;
	specifier: string;
}): string {
	for (let directory = path.resolve(configDirectory); ; directory = path.dirname(directory)) {
		const packageDirectory = path.join(directory, "node_modules", name);
		if (fileSystem.existsSync(path.join(packageDirectory, "package.json"))) {
			return packageDirectory;
		}

		if (path.dirname(directory) === directory) {
			throw new Error(
				`Could not resolve module "${specifier}". Ensure the package is installed.`,
			);
		}
	}
}

function readManifest(fileSystem: FileSystem, manifestPath: string): PackageManifest {
	let json: JSONValue;
	try {
		json = JSON.parse(fileSystem.readFileSync(manifestPath, "utf-8"));
	} catch (err) {
		throw new Error(`Invalid package manifest ${manifestPath}: not valid JSON.`, {
			cause: err,
		});
	}

	const result = manifestSchema(json);
	if (result instanceof type.errors) {
		throw new Error(`Invalid package manifest ${manifestPath}: ${result.summary}`);
	}

	return result;
}

function exportedEntry({
	exports,
	specifier,
	subpath,
}: {
	exports: PathConditions;
	specifier: string;
	subpath: string;
}): string {
	let entries: Array<string>;
	try {
		entries = resolveExports(exports, subpath, RUNTIME_CONDITIONS);
	} catch (err) {
		throw new Error(`Could not resolve module "${specifier}" through its package exports.`, {
			cause: err,
		});
	}

	const [entry] = entries;
	assert(entry !== undefined, "resolveExports returns at least one target or throws");
	return entry;
}

function probeEntry({
	directory,
	fileSystem,
	manifest,
	specifier,
	subpath,
}: {
	directory: string;
	fileSystem: FileSystem;
	manifest: PackageManifest;
	specifier: string;
	subpath: string;
}): string {
	const base = subpath === "" ? (manifest.main ?? "") : subpath;
	const entry = LUAU_EXTENSIONS.map((extension) => `${base}${extension}`).find((candidate) => {
		return fileSystem.existsSync(path.join(directory, candidate));
	});
	if (entry === undefined) {
		throw new Error(`Could not resolve module "${specifier}": its package has no such file.`);
	}

	if (!fileSystem.statSync(path.join(directory, entry)).isDirectory()) {
		return entry;
	}

	const init = INIT_FILES.map((file) => path.join(entry, file)).find((candidate) => {
		return fileSystem.existsSync(path.join(directory, candidate));
	});
	if (init === undefined) {
		throw new Error(
			`Could not resolve module "${specifier}": its package folder "${entry}" has no init.luau or init.lua.`,
		);
	}

	return init;
}
