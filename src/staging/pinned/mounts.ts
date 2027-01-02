import { isRojoTreeNode } from "@isentinel/rojo-utils";

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import * as path from "node:path";

import type { FileSystem } from "../../file-system/file-system.ts";
import { hashBuffer } from "../../file-system/hash.ts";
import { normalizeWindowsPath } from "../../paths/normalize-windows-path.ts";
import type { ChildProcessRunner } from "../../process/child-process.ts";
import { readGlobIgnorePaths } from "../paths/glob-ignore.ts";
import { isJsonObject } from "../paths/relativize-paths.ts";
import { buildWithRojoAsync } from "../place/rojo-builder.ts";
import { findStage } from "../stage.ts";
import type { PinnedMount } from "./mount-scan.ts";
import { findPinnedMounts } from "./mount-scan.ts";
import { PINNED_PARENT_CLASSES } from "./parent-classes.ts";

export interface DemotePinnedMountsOptions {
	childProcess: ChildProcessRunner;
	fileSystem: FileSystem;
	projectDirectory: string;
	projectJson: string;
	shadowDirectory: string;
}

export const PINNED_MOUNT_PASS_VERSION = 1;

const PINNED_XML_CLASS = /(<Item\s+class=")([^"]+)(")/g;
const CLASSED_PROPERTIES =
	/(<Item\s+class="([^"]+)"[^>]*>\s*<Properties>)([\s\S]*?)(<\/Properties>)/g;
const XML_PROPERTY = /<(\w+) name="([^"]+)"[^>]*>[\s\S]*?<\/\1>/g;
const INSTANCE_PROPERTIES = new Set(["AttributesSerialize", "Name", "Tags"]);

export async function demotePinnedMountsAsync({
	childProcess,
	fileSystem,
	projectDirectory,
	projectJson,
	shadowDirectory,
}: DemotePinnedMountsOptions): Promise<string> {
	// Bump PINNED_MOUNT_PASS_VERSION when this output changes.
	const project = JSON.parse(projectJson);
	if (!isRojoTreeNode(project)) {
		return projectJson;
	}

	const stage = findStage(project);
	if (stage === undefined) {
		return projectJson;
	}

	const declaredIgnores = readGlobIgnorePaths(project);
	const pinned = findPinnedMounts({ fileSystem, globIgnorePaths: declaredIgnores, stage });
	if (pinned.length === 0) {
		return projectJson;
	}

	fileSystem.mkdirSync(shadowDirectory, { recursive: true });
	const ignores = await buildStandInsAsync(pinned, {
		childProcess,
		declaredIgnores,
		fileSystem,
		projectDirectory,
		shadowDirectory,
	});

	assert(isJsonObject(project), "a rojo project is a JSON object");
	const file: JSONObject = project;
	file["globIgnorePaths"] = [...ignores];
	return JSON.stringify(file, undefined, 2);
}

function sourceDigest(source: string): string {
	return hashBuffer(Buffer.from(normalizeWindowsPath(source), "utf-8")).slice(0, 8);
}

function foldPinnedClasses(xml: string): string {
	const stripped = xml.replaceAll(CLASSED_PROPERTIES, (match, ...groups) => {
		const [open, declared, body, close] = groups;
		if (!PINNED_PARENT_CLASSES.has(String(declared))) {
			return match;
		}

		const kept = String(body)
			.matchAll(XML_PROPERTY)
			.filter((property) => INSTANCE_PROPERTIES.has(String(property[2])))
			.map((property) => `\n      ${property[0]}`)
			.toArray()
			.join("");
		return `${open}${kept}\n    ${close}`;
	});

	return stripped.replaceAll(PINNED_XML_CLASS, (match, ...groups) => {
		const [open, declared, close] = groups;
		return PINNED_PARENT_CLASSES.has(String(declared))
			? `${String(open)}Folder${String(close)}`
			: match;
	});
}

async function writeFolderShadowAsync({
	childProcess,
	fileSystem,
	globIgnorePaths,
	mount,
	shadowDirectory,
}: {
	childProcess: ChildProcessRunner;
	fileSystem: FileSystem;
	globIgnorePaths: Array<string>;
	mount: PinnedMount;
	shadowDirectory: string;
}): Promise<string> {
	const { name } = mount;
	// The name must stay stable across runs, or the place-reuse key misses.
	const directory = normalizeWindowsPath(shadowDirectory);
	const stem = `${name}-${sourceDigest(mount.source)}`;
	const projectFile = path.posix.join(directory, `${stem}.project.json`);
	const shadowFile = path.posix.join(directory, `${stem}.rbxmx`);

	fileSystem.writeFileSync(
		projectFile,
		JSON.stringify({
			name,
			globIgnorePaths,
			tree: { $path: normalizeWindowsPath(mount.source) },
		}),
	);
	await buildWithRojoAsync({ childProcess, outputPath: shadowFile, projectPath: projectFile });

	fileSystem.writeFileSync(
		shadowFile,
		foldPinnedClasses(fileSystem.readFileSync(shadowFile, "utf-8")),
	);
	return shadowFile;
}

async function standInForAsync(
	mount: PinnedMount,
	{
		childProcess,
		declaredIgnores,
		fileSystem,
		projectDirectory,
		shadowDirectory,
	}: {
		childProcess: ChildProcessRunner;
		declaredIgnores: Array<string>;
		fileSystem: FileSystem;
		projectDirectory: string;
		shadowDirectory: string;
	},
): Promise<Array<string>> {
	const shadow = await writeFolderShadowAsync({
		childProcess,
		fileSystem,
		globIgnorePaths: declaredIgnores,
		mount,
		shadowDirectory,
	});
	if (mount.childName === undefined) {
		mount.target.$path = shadow;
		return [];
	}

	mount.target[mount.childName] = { $path: shadow };
	// Must use the same frame `relativizeProjectPaths` gives every `$path`.
	return [normalizeWindowsPath(path.relative(projectDirectory, mount.source))];
}

async function buildStandInsAsync(
	pinned: Array<PinnedMount>,
	options: {
		childProcess: ChildProcessRunner;
		declaredIgnores: Array<string>;
		fileSystem: FileSystem;
		projectDirectory: string;
		shadowDirectory: string;
	},
): Promise<Set<string>> {
	const ignores = new Set(options.declaredIgnores);
	for (const mount of pinned) {
		const replacements = await standInForAsync(mount, options);
		for (const replaced of replacements) {
			ignores.add(replaced);
		}
	}

	return ignores;
}
