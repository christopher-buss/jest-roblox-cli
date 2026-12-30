import * as path from "node:path";

import type { AuthoredItems } from "../coverage-data/coverage-map.ts";
import { writeCoverageMap } from "../coverage-data/coverage-map.ts";
import type {
	CoverageManifest,
	FileOrigin,
	InstrumentedFileRecord,
} from "../coverage-data/manifest/manifest.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import { hashBuffer } from "../file-system/hash.ts";
import { luauParser } from "../luau/parser.ts";
import type { PosixRoot } from "../paths/normalize-windows-path.ts";
import { normalizeWindowsPath, underRoot } from "../paths/normalize-windows-path.ts";
import { NOOP_TIMING_COLLECTOR, type TimingCollector } from "../timing/orchestration-collector.ts";
import type { AuthoredCoverageIssue } from "./authored/authored-coverage-error.ts";
import { AuthoredCoverageError } from "./authored/authored-coverage-error.ts";
import { planAuthoredCoverage } from "./authored/authored-coverage.ts";
import type { CollectorResult } from "./coverage/accumulator.ts";
import { collectCoverage } from "./coverage/collector.ts";
import { buildCoverageMap } from "./coverage/map-builder.ts";
import type { CopyIgnoreMatcher } from "./discover-files.ts";
import { discoverRootFiles } from "./discover-files.ts";
import type { FileOriginResolver } from "./file-origin.ts";
import { insertProbes } from "./probe-inserter.ts";
import { clearDirectoryAtFilePath, createShadowDirectory } from "./shadow-entry.ts";

export const INSTRUMENTER_VERSION = 11;

export const COV_MAP_SUFFIX = ".cov-map";

const LUAU_EXTENSION = /\.luau?$/;

/** Instruments one root and returns its file records. */
export type Instrumenter = typeof instrumentRoot;

/** Inputs of {@link instrumentRoot}. */
interface InstrumentRootOptions {
	/** File system to read the root from and write the shadow to. */
	fileSystem: FileSystem;
	/**
	 * Must match the shadow copy's gate, else an ignored module gets probed.
	 */
	isCopyIgnored?: CopyIgnoreMatcher | undefined;
	/** Root of the compiled Luau files to instrument. */
	luauRoot: PosixRoot;
	/**
	 * Declared file origins. A generated file gets probes for the TypeScript
	 * items it was compiled from instead of its Luau statements and functions.
	 */
	origins?: FileOriginResolver | undefined;
	/** Directory the instrumented copies are written to. */
	shadowDir: string;
	/** Root-relative paths to leave without probes. */
	skipFiles?: Set<string> | undefined;
	/** Collector for the phase timings; none are recorded when absent. */
	timing?: TimingCollector | undefined;
}

interface ShadowPathContext {
	createdDirectories: Set<string>;
	shadowDir: string;
}

interface InstrumentFileContext extends ShadowPathContext {
	fileSystem: FileSystem;
	issues: Array<AuthoredCoverageIssue>;
	luauRoot: PosixRoot;
	origins: FileOriginResolver | undefined;
	timing: TimingCollector;
}

interface DeclaredOrigin {
	declaredPath: string;
	generated: Extract<FileOrigin, { kind: "generated" }>;
}

interface TwinOutput {
	coverageMap: ReturnType<typeof buildCoverageMap>;
	coverageMapOutputPath: string;
	instrumentedSource: string;
	shadowFilePath: string;
}

/**
 * Write a probed copy of each prod Luau file under a root to the shadow.
 * @param options - Root, shadow directory, file system and filters.
 * @returns The coverage record of each instrumented file, by root-relative path.
 * @throws {AuthoredCoverageError} When a generated file holds an authored item
 *   its Luau cannot count reliably.
 */
function instrumentRoot(options: InstrumentRootOptions): CoverageManifest["files"] {
	const { fileSystem, isCopyIgnored, luauRoot, origins, shadowDir, skipFiles } = options;
	const timing = options.timing ?? NOOP_TIMING_COLLECTOR;

	const fileList = timing.profile("discover-files", () => {
		return [...discoverRootFiles(luauRoot, { fileSystem, isCopyIgnored }).instrumentable];
	});

	const files: CoverageManifest["files"] = {};
	const context = {
		createdDirectories: new Set<string>(),
		fileSystem,
		issues: [],
		luauRoot,
		origins,
		shadowDir,
		timing,
	} satisfies InstrumentFileContext;

	for (const relativePath of fileList) {
		if (skipFiles?.has(relativePath) === true) {
			continue;
		}

		const record = instrumentFile(relativePath, context);
		files[record.key] = record;
	}

	if (context.issues.length > 0) {
		throw new AuthoredCoverageError(context.issues);
	}

	return files;
}

export const nodeInstrumenter: Instrumenter = instrumentRoot;

interface FileCoverage {
	authored: AuthoredItems | undefined;
	result: CollectorResult;
}

function ensureShadowDirectory({
	createdDirectories,
	directory,
	fileSystem,
}: {
	createdDirectories: Set<string>;
	directory: string;
	fileSystem: FileSystem;
}): void {
	if (createdDirectories.has(directory)) {
		return;
	}

	createShadowDirectory(directory, fileSystem);
	createdDirectories.add(directory);
}

function prepareTwinPath({
	createdDirectories,
	fileSystem,
	relativePath,
	shadowDir,
	shadowFilePath,
}: ShadowPathContext & {
	fileSystem: FileSystem;
	relativePath: string;
	shadowFilePath: string;
}): void {
	let directory = shadowDir;
	ensureShadowDirectory({ createdDirectories, directory, fileSystem });

	const parent = path.dirname(relativePath);
	if (parent !== ".") {
		for (const segment of parent.split("/")) {
			directory = path.join(directory, segment);
			ensureShadowDirectory({ createdDirectories, directory, fileSystem });
		}
	}

	clearDirectoryAtFilePath(shadowFilePath, fileSystem);
}

function publishTwin(
	{ coverageMap, coverageMapOutputPath, instrumentedSource, shadowFilePath }: TwinOutput,
	{
		createdDirectories,
		fileSystem,
		relativePath,
		shadowDir,
	}: Pick<InstrumentFileContext, "createdDirectories" | "fileSystem" | "shadowDir"> & {
		relativePath: string;
	},
): void {
	prepareTwinPath({ createdDirectories, fileSystem, relativePath, shadowDir, shadowFilePath });
	fileSystem.writeFileSync(shadowFilePath, instrumentedSource);
	writeCoverageMap({ filePath: coverageMapOutputPath, fileSystem, map: coverageMap });
}

function collectFileCoverage({
	context,
	origin,
	relativePath,
	source,
}: {
	context: InstrumentFileContext;
	origin: DeclaredOrigin | undefined;
	relativePath: string;
	source: string;
}): FileCoverage {
	const { fileSystem, timing } = context;
	const parsed = timing.profile("parse-ast", () => luauParser.parse(source));
	if (!parsed.ok) {
		throw new Error(`Failed to parse ${relativePath}: ${parsed.errors.join("; ")}`);
	}

	if (origin === undefined) {
		const result = timing.profile("collect-coverage", () => collectCoverage(parsed, source));
		return { authored: undefined, result };
	}

	const { declaredPath, generated } = origin;
	const planned = timing.profile("plan-authored", () => {
		return planAuthoredCoverage({
			luau: parsed.root,
			luauSource: source,
			source: fileSystem.readFileSync(path.resolve(generated.sourcePath)).toString("utf-8"),
			sourceMap: fileSystem
				.readFileSync(path.resolve(generated.sourceMapPath))
				.toString("utf-8"),
			sourcePath: declaredPath,
		});
	});
	context.issues.push(...planned.issues);
	return { authored: planned.authored, result: planned.result };
}

function generatedOrigin(
	context: InstrumentFileContext,
	fileKey: string,
): DeclaredOrigin | undefined {
	const generated = context.origins?.originOf(fileKey);
	const declaredPath = context.origins?.declaredSourceOf(fileKey);
	return declaredPath !== undefined && generated?.kind === "generated"
		? { declaredPath, generated }
		: undefined;
}

function buildCollectorResult(
	sourceBuffer: ReturnType<FileSystem["readFileSync"]>,
	{
		context,
		fileKey,
		relativePath,
	}: { context: InstrumentFileContext; fileKey: string; relativePath: string },
): FileCoverage & { instrumentedSource: string } {
	const source = sourceBuffer.toString("utf-8");
	const origin = generatedOrigin(context, fileKey);
	const coverage = collectFileCoverage({ context, origin, relativePath, source });
	return {
		...coverage,
		instrumentedSource: context.timing.profile("probe-insert", () => {
			return insertProbes({ fileKey, result: coverage.result, source });
		}),
	};
}

function countOf(items: Record<string, unknown> | undefined, fallback: number): number {
	return items === undefined ? fallback : Object.keys(items).length;
}

function coverageMapOf({ authored, result }: FileCoverage): TwinOutput["coverageMap"] {
	const map = buildCoverageMap(result);
	return authored === undefined ? map : { ...map, authored };
}

function countsOf({
	authored,
	result,
}: FileCoverage): Pick<InstrumentedFileRecord, "functionCount" | "statementCount"> {
	return {
		functionCount: countOf(authored?.functions, result.functions.length),
		statementCount: countOf(authored?.statements, result.statements.length),
	};
}

function instrumentFile(
	relativePath: string,
	context: InstrumentFileContext,
): InstrumentedFileRecord {
	const { createdDirectories, fileSystem, luauRoot, shadowDir, timing } = context;
	// Join key: `insertProbes` bakes this same string into the preamble.
	const fileKey = underRoot(luauRoot, relativePath);
	const shadowFilePath = path.join(shadowDir, relativePath);
	const coverageMapOutputPath = shadowFilePath.replace(LUAU_EXTENSION, () => COV_MAP_SUFFIX);

	const sourceBuffer = timing.profile("read-source", () => {
		return fileSystem.readFileSync(path.resolve(fileKey));
	});
	const coverage = buildCollectorResult(sourceBuffer, { context, fileKey, relativePath });
	const twin = {
		coverageMap: timing.profile("map-build", () => coverageMapOf(coverage)),
		coverageMapOutputPath,
		instrumentedSource: coverage.instrumentedSource,
		shadowFilePath,
	};

	timing.profile("write-shadow", () => {
		publishTwin(twin, { createdDirectories, fileSystem, relativePath, shadowDir });
	});

	return {
		key: fileKey,
		branchCount: coverage.result.branches.length,
		coverageMapPath: normalizeWindowsPath(coverageMapOutputPath),
		instrumentedLuauPath: normalizeWindowsPath(shadowFilePath),
		originalLuauPath: fileKey,
		sourceHash: hashBuffer(sourceBuffer),
		sourceMapPath: `${fileKey}.map`,
		...countsOf(coverage),
	};
}
