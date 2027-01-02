import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

import { ConfigError } from "../config/errors.ts";
import { isSeaBuild } from "../process/sea.ts";
import { isLuauTypeTestFile } from "../test-files/test-file-kind.ts";
import type { TimingCollector } from "../timing/orchestration-collector.ts";
import { mergeJestResults } from "../types/jest-result-merge.ts";
import type { JestResult } from "../types/jest-result-types.ts";
import type { RunTypecheck, TypecheckOptions } from "./runner.ts";
import { DEFAULT_SPAWN_TIMEOUT } from "./spawn-checker.ts";

export interface TypecheckGroupEntry {
	cwd: string;
	files: Array<string>;
	ignoreSourceErrors?: boolean | undefined;
	spawnTimeout?: number | undefined;
	tsconfig?: string | undefined;
}

export interface TypecheckPassOutcome {
	elapsedMs: number;
	result?: JestResult | undefined;
}

type TypecheckGroupPolicy = Pick<TypecheckOptions, "timeout">;

type RunTypecheckGroup = (group: TypecheckGroupEntry) => Promise<JestResult>;

interface GroupAccumulator {
	cwd: string;
	files: Set<string>;
	ignoreSourceErrors: boolean;
	spawnTimeout: number;
	tsconfig?: string | undefined;
}

export function assertTypecheckAvailable(entries: ReadonlyArray<TypecheckGroupEntry>): void {
	if (!isSeaBuild()) {
		return;
	}

	const hasTypeScriptFile = entries.some(({ files }) => {
		return files.some((file) => !isLuauTypeTestFile(file));
	});
	if (hasTypeScriptFile) {
		throw new ConfigError(
			"--typecheck is not available in the standalone binary. Install via npm instead.",
		);
	}
}

export async function runPolicyTypecheckPassAsync<P extends TypecheckGroupPolicy>({
	entries,
	finishGroup = (result) => result,
	policyByDirectory,
	runTypecheck,
}: {
	entries: ReadonlyArray<TypecheckGroupEntry>;
	finishGroup?: (result: JestResult, policy: P) => JestResult;
	policyByDirectory: ReadonlyMap<string, P>;
	runTypecheck: RunTypecheck;
}): Promise<TypecheckPassOutcome> {
	return runTypecheckPassAsync(entries, async (group) => {
		const policy = policyByDirectory.get(group.cwd);
		assert(policy !== undefined, `no Type Test policy for ${group.cwd}`);
		return finishGroup(await checkTypecheckGroupAsync({ group, policy, runTypecheck }), policy);
	});
}

export function recordTypecheckPass(timing: TimingCollector, outcome: TypecheckPassOutcome): void {
	if (outcome.elapsedMs > 0) {
		timing.record("runTypecheck", outcome.elapsedMs);
	}
}

function collectGroups(entries: ReadonlyArray<TypecheckGroupEntry>): Array<GroupAccumulator> {
	const groups = new Map<string, GroupAccumulator>();
	for (const entry of entries) {
		for (const file of entry.files) {
			const isLuau = isLuauTypeTestFile(file);
			const tsconfig = isLuau ? undefined : entry.tsconfig;
			const key = JSON.stringify([isLuau, entry.cwd, tsconfig ?? null]);
			let group = groups.get(key);
			if (group === undefined) {
				group = {
					cwd: entry.cwd,
					files: new Set(),
					ignoreSourceErrors: true,
					spawnTimeout: 0,
					tsconfig,
				};

				groups.set(key, group);
			}

			group.files.add(file);
			group.ignoreSourceErrors &&= entry.ignoreSourceErrors === true;
			group.spawnTimeout = Math.max(
				group.spawnTimeout,
				entry.spawnTimeout ?? DEFAULT_SPAWN_TIMEOUT,
			);
		}
	}

	return [...groups.values()];
}

async function groupTypecheckPassesAsync(
	entries: ReadonlyArray<TypecheckGroupEntry>,
	run: RunTypecheckGroup,
): Promise<JestResult | undefined> {
	async function toResultAsync(group: GroupAccumulator): Promise<JestResult> {
		return run({ ...group, files: [...group.files] });
	}

	const groups = collectGroups(entries);
	if (groups.length === 0) {
		return undefined;
	}

	const results = await Promise.all(groups.map(toResultAsync));
	return mergeJestResults(results);
}

async function runTypecheckPassAsync(
	entries: ReadonlyArray<TypecheckGroupEntry>,
	run: RunTypecheckGroup,
): Promise<TypecheckPassOutcome> {
	if (entries.length === 0) {
		return { elapsedMs: 0 };
	}

	const start = performance.now();
	const result = await groupTypecheckPassesAsync(entries, run);
	return { elapsedMs: performance.now() - start, result };
}

async function checkTypecheckGroupAsync({
	group,
	policy,
	runTypecheck,
}: {
	group: TypecheckGroupEntry;
	policy: TypecheckGroupPolicy;
	runTypecheck: RunTypecheck;
}): Promise<JestResult> {
	return runTypecheck({
		files: group.files,
		ignoreSourceErrors: group.ignoreSourceErrors,
		rootDir: group.cwd,
		spawnTimeout: group.spawnTimeout,
		timeout: policy.timeout,
		tsconfig: group.tsconfig,
	});
}
