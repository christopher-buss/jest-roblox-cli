import { type } from "arktype";
import path from "node:path";

import type { DirectoryEntry, FileSystem } from "../file-system.ts";
import { nodeFileSystem } from "../file-system.ts";
import { treeSchema } from "../project-schema.ts";
import type { PartitionInfo, RbxPath } from "../rbx-path.ts";
import { unwrapPath } from "../tree/tree-node.ts";
import {
	convertToLuau,
	isRojoProjectFileName,
	ROJO_DEFAULT_NAME,
	ROJO_MODULE_EXTS,
} from "./file-paths.ts";

/** Resolver tree metadata and children, including legacy property arrays. */
export type RojoTree = RojoTreeMembers & RojoTreeMetadata;

export interface RojoWalk {
	filePathToRbxPathMap: Map<string, RbxPath>;
	isGame: boolean;
	partitions: Array<PartitionInfo>;
	walkedConfigFiles: Set<string>;
	walkedDirectories: Set<string>;
	warnings: Array<string>;
}

/** The `$`-prefixed keys of a Rojo tree node. */
interface RojoTreeMetadata {
	/** The class of the instance the node builds. */
	$className?: string;
	/** Whether Rojo keeps instances it did not create. */
	$ignoreUnknownInstances?: boolean;
	/** The file or directory the node mounts. */
	$path?:
		| string
		| {
				/** A mount Rojo skips when the path is missing. */
				optional: string;
		  };
	/** Property values for the instance, in the current or legacy form. */
	$properties?: Array<JSONValue> | JSONObject;
}

/** The child nodes of a Rojo tree node, by instance name. */
interface RojoTreeMembers {
	[name: string]:
		| Array<JSONValue>
		| boolean
		| JSONObject
		| RojoTree
		| string
		| undefined
		| {
				/** A mount Rojo skips when the path is missing. */
				optional: string;
		  };
}

interface RojoFile {
	name: string;
	servePort?: number;
	tree: RojoTree;
}

const rojoFileSchema = type({
	"name": "string",
	"servePort?": "number",
	"tree": treeSchema,
}).as<RojoFile>();

class RojoWalker {
	private readonly filePathToRbxPathMap = new Map<string, RbxPath>();
	private readonly fileSystem: FileSystem;
	private readonly partitions = new Array<PartitionInfo>();
	private readonly rbxPath = new Array<string>();
	private readonly realpathCache = new Map<string, string>();
	private readonly walkedConfigFiles = new Set<string>();
	private readonly walkedDirectories = new Set<string>();
	private readonly warnings = new Array<string>();

	private isGame = false;

	constructor(fileSystem: FileSystem) {
		this.fileSystem = fileSystem;
	}

	public parseConfig(rojoConfigFilePath: string, doNotPush = false): void {
		if (!this.fileSystem.existsSync(rojoConfigFilePath)) {
			this.warn(`RojoResolver: Path does not exist "${rojoConfigFilePath}"`);
			return;
		}

		const realPath = this.cachedRealpath(rojoConfigFilePath);
		this.walkedConfigFiles.add(realPath);

		let configJson: JSONValue | undefined;
		try {
			configJson = JSON.parse(this.fileSystem.readFileSync(realPath, "utf8"));
		} catch {
			// Malformed JSON: leave configJson undefined and fall through so it
			// is reported as an invalid configuration rather than crashing the
			// caller.
		}

		const config = parseRojoConfig(configJson);
		if (config === undefined) {
			this.warn("RojoResolver: Invalid configuration!");
			return;
		}

		this.parseTree({
			name: doNotPush ? undefined : config.name,
			basePath: path.dirname(rojoConfigFilePath),
			tree: config.tree,
		});
	}

	public parseTree({
		name,
		basePath,
		tree,
	}: {
		basePath: string;

		name?: string | undefined;
		tree: RojoTree;
	}): void {
		if (name !== undefined) {
			this.rbxPath.push(name);
		}

		const treePath = unwrapPath(tree.$path);
		if (treePath !== undefined) {
			this.parsePath(path.resolve(basePath, treePath));
		}

		if (tree.$className === "DataModel") {
			this.isGame = true;
		}

		const childNames = Object.keys(tree).filter((value) => !value.startsWith("$"));
		for (const childName of childNames) {
			const child = tree[childName];
			if (isRojoTree(child)) {
				this.parseTree({ name: childName, basePath, tree: child });
			}
		}

		if (name !== undefined) {
			this.rbxPath.pop();
		}
	}

	public result(): RojoWalk {
		return {
			filePathToRbxPathMap: this.filePathToRbxPathMap,
			isGame: this.isGame,
			partitions: this.partitions,
			walkedConfigFiles: this.walkedConfigFiles,
			walkedDirectories: this.walkedDirectories,
			warnings: this.warnings,
		};
	}

	private cachedRealpath(targetPath: string): string {
		let resolved = this.realpathCache.get(targetPath);
		if (resolved === undefined) {
			resolved = this.fileSystem.realpathSync(targetPath);
			this.realpathCache.set(targetPath, resolved);
		}

		return resolved;
	}

	private classifyEntry(
		directory: string,
		entry: DirectoryEntry,
	): undefined | { isDirectory: boolean; isFile: boolean } {
		let isFile = entry.isFile();
		let isDirectory = entry.isDirectory();
		if (isFile || isDirectory) {
			return { isDirectory, isFile };
		}

		const childPath = path.join(directory, entry.name);
		try {
			const stat = this.fileSystem.statSync(childPath, { throwIfNoEntry: false });
			if (stat === undefined) {
				this.warn(`RojoResolver: Failed to resolve "${childPath}" (target does not exist)`);
				return undefined;
			}

			this.cachedRealpath(childPath);
			isFile = stat.isFile();
			isDirectory = stat.isDirectory();
		} catch (err) {
			this.warn(`RojoResolver: Failed to resolve "${childPath}" (${String(err)})`);
			return undefined;
		}

		return { isDirectory, isFile };
	}

	private parseDirectory(luauPath: string, realPath: string): void {
		const isDirectory =
			this.fileSystem.existsSync(realPath) &&
			this.fileSystem.statSync(realPath).isDirectory();
		if (isDirectory) {
			this.walkedDirectories.add(realPath);
		}

		if (isDirectory && this.fileSystem.readdirSync(realPath).includes(ROJO_DEFAULT_NAME)) {
			this.parseConfig(path.join(luauPath, ROJO_DEFAULT_NAME), true);
			return;
		}

		this.partitions.unshift({ fsPath: luauPath, rbxPath: [...this.rbxPath] });
		if (isDirectory) {
			this.searchDirectory(luauPath);
		}
	}

	private parsePath(itemPath: string): void {
		const luauPath = convertToLuau(itemPath);

		if (isRojoProjectFileName(path.basename(luauPath))) {
			this.parseConfig(luauPath, true);
			return;
		}

		const realPath = this.fileSystem.existsSync(luauPath)
			? this.cachedRealpath(luauPath)
			: luauPath;
		const extension = path.extname(luauPath);
		if (ROJO_MODULE_EXTS.has(extension)) {
			this.filePathToRbxPathMap.set(luauPath, [...this.rbxPath]);
		} else {
			this.parseDirectory(luauPath, realPath);
		}
	}

	private searchChildren(directory: string, directoryEntries: Array<DirectoryEntry>): void {
		const projectFiles = new Array<string>();
		const subDirectories = new Array<{ name: string; path: string }>();

		for (const entry of directoryEntries) {
			const kind = this.classifyEntry(directory, entry);
			if (kind === undefined) {
				continue;
			}

			const childPath = path.join(directory, entry.name);
			if (kind.isFile && isRojoProjectFileName(entry.name)) {
				projectFiles.push(childPath);
			} else if (kind.isDirectory) {
				subDirectories.push({ name: entry.name, path: childPath });
			}
		}

		for (const childPath of projectFiles) {
			this.parseConfig(childPath);
		}

		for (const { name, path: childPath } of subDirectories) {
			this.searchDirectory(childPath, name);
		}
	}

	private searchDirectory(directory: string, item?: string): void {
		const realPath = this.cachedRealpath(directory);
		this.walkedDirectories.add(realPath);
		const directoryEntries = this.fileSystem.readdirSync(directory, { withFileTypes: true });

		if (directoryEntries.some((entry) => entry.name === ROJO_DEFAULT_NAME)) {
			this.parseConfig(path.join(directory, ROJO_DEFAULT_NAME));
			return;
		}

		if (item !== undefined) {
			this.rbxPath.push(item);
		}

		this.searchChildren(directory, directoryEntries);

		if (item !== undefined) {
			this.rbxPath.pop();
		}
	}

	private warn(message: string): void {
		this.warnings.push(message);
	}
}

export function walkRojoConfig(
	rojoConfigFilePath: string,
	fileSystem: FileSystem = nodeFileSystem,
): RojoWalk {
	const walker = new RojoWalker(fileSystem);
	walker.parseConfig(path.resolve(rojoConfigFilePath), true);
	return walker.result();
}

export function walkRojoTree(
	{ basePath, tree }: { basePath: string; tree: RojoTree },
	fileSystem: FileSystem = nodeFileSystem,
): RojoWalk {
	const walker = new RojoWalker(fileSystem);
	walker.parseTree({ basePath, tree });
	return walker.result();
}

function parseRojoConfig(value: JSONValue | undefined): RojoFile | undefined {
	const result = rojoFileSchema(value);
	return result instanceof type.errors ? undefined : result;
}

function isRojoTree(value: JSONValue | RojoTree[string]): value is RojoTree {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
