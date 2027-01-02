import type { LuauParser } from "@isentinel/luau-ast/parser";

import * as path from "node:path";

import type { FileSystem } from "../file-system/file-system.ts";
import { dropDriveLetter, normalizeWindowsPath } from "../paths/normalize-windows-path.ts";
import { isTsSource } from "../test-files/extensions.ts";
import type { TimingCollector } from "../timing/orchestration-collector.ts";
import type { TsconfigReader } from "../tsconfig/tsconfig-mappings.ts";
import type { ChangeKind, ChangeScope } from "./change-scope.ts";
import { classifyChange } from "./change-scope.ts";
import type { LuauOutputResolver } from "./graph/luau-output.ts";
import { createLuauOutputResolver } from "./graph/luau-output.ts";
import type { DependencyReader } from "./graph/module-dependencies.ts";
import { createReaderCache } from "./graph/module-dependencies.ts";

export interface RelatedFileFilterOptions {
	fileSystem: FileSystem;
	parser: LuauParser;
	relatedFiles: ReadonlyArray<string>;
	scope?: ChangeScope | undefined;
	timing: TimingCollector;
	tsconfigReader: TsconfigReader;
}

export type RelatedFileFilter = (
	testFiles: Array<string>,
	project: RelatedProject,
) => Array<string>;

interface RelatedProject {
	rojoProjectPath: string | undefined;
	rootDirectory: string;
}

interface DependencyGraph {
	dependents: ReadonlyMap<string, ReadonlySet<string>>;
	isOpen: boolean;
	modules: ReadonlySet<string>;
}

interface Change {
	key: string;
	kind: ChangeKind;
}

interface ChangeContext {
	keyOf: (file: string) => string;
	outputOf: LuauOutputResolver;
	scope: ChangeScope | undefined;
}

const EVERY_TEST = "every";

export function createRelatedFileFilter({
	fileSystem,
	parser,
	relatedFiles,
	scope,
	timing,
	tsconfigReader,
}: RelatedFileFilterOptions): RelatedFileFilter {
	const outputOf = memoize(createLuauOutputResolver({ fileSystem, tsconfigReader }));
	const keyOf = memoize((file) => toModuleKey(fileSystem, file));
	const readerOf = createReaderCache({
		fileSystem,
		parser,
		relatedKeys: relatedFiles.map((file) => normalizeWindowsPath(file)),
	});
	const changes = relatedFiles.map((file) => toChange({ keyOf, outputOf, scope }, file));

	return (testFiles, { rojoProjectPath, rootDirectory }) => {
		function rootOf(file: string): string {
			return toRoot({ file, outputOf, rootDirectory });
		}

		const reached = timing.profile("buildDependencyGraph", () => {
			const graph = collectGraph({
				dependenciesOf: readerOf(rojoProjectPath),
				keyOf,
				roots: testFiles.map(rootOf),
			});
			return selectReached(
				changes,
				scope === undefined ? { ...graph, isOpen: false } : graph,
			);
		});
		return reached === EVERY_TEST
			? testFiles
			: testFiles.filter((file) => reached.has(keyOf(rootOf(file))));
	};
}

function toRoot({
	file,
	outputOf,
	rootDirectory,
}: {
	file: string;
	outputOf: LuauOutputResolver;
	rootDirectory: string;
}): string {
	const absolute = normalizeWindowsPath(path.resolve(rootDirectory, file));
	const module = isTsSource(absolute) ? outputOf(absolute) : undefined;
	return module === undefined ? absolute : normalizeWindowsPath(module);
}

function toChange({ keyOf, outputOf, scope }: ChangeContext, file: string): Change {
	const module = isTsSource(file) ? outputOf(file) : undefined;
	const key = keyOf(module ?? file);
	if (scope === undefined) {
		return { key, kind: "module" };
	}

	const kind = classifyChange(scope, normalizeWindowsPath(file));
	return {
		key,
		kind:
			kind === "trigger" || module === undefined
				? kind
				: classifyChange(scope, normalizeWindowsPath(module)),
	};
}

function walkDependents(
	starts: ReadonlyArray<string>,
	dependents: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlySet<string> {
	const reached = new Set(starts);
	const pending = [...starts];
	for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
		const fileDependents = dependents.get(file) ?? new Set<string>();
		const unreached = fileDependents
			.values()
			.filter((dependent) => !reached.has(dependent))
			.toArray();
		for (const dependent of unreached) {
			reached.add(dependent);
			pending.push(dependent);
		}
	}

	return reached;
}

function selectReached(
	changes: ReadonlyArray<Change>,
	graph: DependencyGraph,
): ReadonlySet<string> | typeof EVERY_TEST {
	const starts: Array<string> = [];
	for (const { key, kind } of changes) {
		const isModule = graph.modules.has(key);
		if (kind === "trigger" || (kind === "opaque" && !isModule)) {
			return EVERY_TEST;
		}

		if (isModule || kind === "module") {
			starts.push(key);
		}
	}

	if (starts.length > 0 && graph.isOpen) {
		return EVERY_TEST;
	}

	return walkDependents(starts, graph.dependents);
}

function memoize<T>(compute: (file: string) => T): (file: string) => T {
	const cache = new Map<string, { value: T }>();
	return (file) => {
		let entry = cache.get(file);
		if (entry === undefined) {
			entry = { value: compute(file) };
			cache.set(file, entry);
		}

		return entry.value;
	};
}

function toModuleKey(fileSystem: FileSystem, file: string): string {
	const absolute = path.resolve(file);
	const real = fileSystem.existsSync(absolute) ? fileSystem.realpathSync(absolute) : absolute;
	return dropDriveLetter(normalizeWindowsPath(real));
}

function collectGraph({
	dependenciesOf,
	keyOf,
	roots,
}: {
	dependenciesOf: DependencyReader;
	keyOf: (file: string) => string;
	roots: ReadonlyArray<string>;
}): DependencyGraph {
	const dependents = new Map<string, Set<string>>();
	const modules = new Set(roots.map(keyOf));
	const visited = new Set(roots);
	const pending = [...roots];
	let isOpen = false;
	for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
		const fileKey = keyOf(file);
		const read = dependenciesOf(file);
		isOpen ||= read.isOpen;
		for (const dependency of read.dependencies) {
			const dependencyKey = keyOf(dependency);
			let known = dependents.get(dependencyKey);
			if (known === undefined) {
				known = new Set();
				dependents.set(dependencyKey, known);
			}

			known.add(fileKey);
			modules.add(dependencyKey);
			if (visited.has(dependency)) {
				continue;
			}

			visited.add(dependency);
			pending.push(dependency);
		}
	}

	return { dependents, isOpen, modules };
}
