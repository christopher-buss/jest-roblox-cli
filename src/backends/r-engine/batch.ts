import { type } from "arktype";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { DEFAULT_CONFIG } from "../../config/resolved/resolved-config.ts";
import { errorMessage } from "../../errors/error-message.ts";
import { MissingGapRecordError } from "../../errors/infrastructure-failure.ts";
import type { GapRecord } from "../../gaps/gaps.ts";
import { LuauScriptError } from "../../jest-output/luau-script-error.ts";
import type { EnvelopeEntry } from "../../protocol/envelope.ts";
import { TestProgress, testProgressPrefix } from "../../protocol/runner/test-progress.ts";
import { indexArgv } from "../../runner-payload/jest-argv.ts";
import {
	generateMaterializerScript,
	toMaterializerEntry,
} from "../../runner-payload/materializer-script.ts";
import { generateTestScript } from "../../runner-payload/test-script.ts";
import { decodeEnvelope } from "../envelope.ts";
import type { ProjectJob, RawBackendEntry } from "../interface.ts";
import type { RengineBatchOutput } from "./executable/process.ts";
import { readJobProgress } from "./job-progress.ts";
import { defaultTimeoutReason, timedOutJob } from "./timeout.ts";

const summarySchema = type({
	"+": "ignore",
	"failure?": "string | null",
	"output": type({ "+": "ignore", "kind": "string", "message": "string" }).array(),
	"script_timeouts?": "number.integer >= 0",
	"status": "string",
	"unemulated?": type({
		"+": "ignore",
		"count": "number.integer >= 1",
		"member": "string",
	}).array(),
});

const batchSchema = type({
	"+": "ignore",
	"results": type({
		"id": "string",
		"+": "ignore",
		"code": "number",
		"error?": "string",
		"summary?": summarySchema,
	}).array(),
});

interface PreparedBatchJob {
	job: ProjectJob;
	progressPrefix: string;
}

type Summary = typeof summarySchema.infer;
type BatchResult = (typeof batchSchema.infer.results)[number] | undefined;

const WALL_TIMEOUT_EXIT_CODE = 124;
const SCRIPT_TIMEOUT_EXIT_CODE = 126;

export function buildBatchRequest({
	jobs,
	placeFile,
	workers,
}: {
	jobs: ReadonlyArray<ProjectJob>;
	placeFile: string;
	workers: number;
}): { input: string; preparedJobs: Array<PreparedBatchJob> } {
	const runArgs = fixedRunArgs();
	const preparedJobs = jobs.map((job): PreparedBatchJob => {
		return { job, progressPrefix: `${testProgressPrefix()}${randomUUID()}:` };
	});
	const batchJobs = preparedJobs.map(({ job, progressPrefix }, index) => {
		const wallSeconds = (job.argv.runnerTimeoutMs ?? DEFAULT_CONFIG.projectTimeout) / 1000;
		return {
			id: index.toString(),
			args: [
				"--harness",
				"JestRoblox.luau",
				"--snapshot",
				placeFile,
				...runArgs,
				"--max-wall-seconds",
				wallSeconds.toString(),
			],
			harness: buildHarness(jobScript(job, { index, progressPrefix })),
		};
	});
	return { input: JSON.stringify({ jobs: batchJobs, workers }), preparedJobs };
}

export function readBatchResults({
	output,
	preparedJobs,
	version,
}: {
	output: RengineBatchOutput;
	preparedJobs: ReadonlyArray<PreparedBatchJob>;
	version: string;
}): Array<RawBackendEntry> {
	const batch = parseBatch(output);
	const byId = new Map(batch.results.map((result) => [result.id, result]));
	const blockedNotice =
		`r-engine ${version} does not emulate these members. Update r-engine, or report them at ` +
		"https://github.com/Anime-Vanguards/r-engine/issues/new/choose.";
	return preparedJobs.map(({ job, progressPrefix }, jobIndex) => {
		return {
			blockedNotice,
			...readJobResult(byId.get(jobIndex.toString()), {
				job,
				jobIndex,
				prefix: progressPrefix,
			}),
			jobIndex,
		};
	});
}

function jobScript(
	job: ProjectJob,
	{ index, progressPrefix }: { index: number; progressPrefix: string },
): string {
	const progress = { [TestProgress.ConfigKey]: progressPrefix };
	if (job.pkg === undefined) {
		return generateTestScript([{ ...indexArgv(job.argv, index), ...progress }]);
	}

	const entry = toMaterializerEntry(job, index);
	return generateMaterializerScript([{ ...entry, config: { ...entry.config, ...progress } }]);
}

function fixedRunArgs(): Array<string> {
	return [
		"--host-clock",
		"--run-context",
		"server",
		"--mode",
		"play",
		"--identity",
		"4",
		"--unemulated",
		"error",
		"--seconds",
		"3600",
		"--max-script-timeouts",
		"1",
	];
}

function envelopeMark(): string {
	return "@@jest-roblox-envelope@@";
}

function buildHarness(source: string): string {
	return [
		"local function runTests(...)",
		source,
		"end",
		"",
		"return function(Context)",
		`\tprint(${JSON.stringify(envelopeMark())} .. (runTests(Context.HostElapsedSeconds)))`,
		'\tprint("@done")',
		"end",
		"",
	].join("\n");
}

function checkGapCounts(
	gaps: GapRecord | undefined,
	{ id, unemulated }: { id: string; unemulated: NonNullable<Summary["unemulated"]> },
): void {
	const totals = new Map<string, number>();
	if (gaps !== undefined) {
		for (const tally of [gaps.unattributed, ...gaps.attributed.map((entry) => entry.gaps)]) {
			for (const [member, count] of Object.entries(tally)) {
				totals.set(member, (totals.get(member) ?? 0) + count);
			}
		}
	}

	for (const { count, member } of unemulated) {
		if (totals.get(member) !== count) {
			throw new MissingGapRecordError(
				`r-engine job ${id} gap counts do not match for ${member}`,
			);
		}

		totals.delete(member);
	}

	if (totals.size > 0) {
		throw new MissingGapRecordError(`r-engine job ${id} gap counts do not match its summary`);
	}
}

function decodeEntry(
	id: string,
	line: Summary["output"][number] | undefined,
): undefined | { entry: EnvelopeEntry; runnerTimedOut: boolean } {
	if (line === undefined) {
		return undefined;
	}

	const envelope = line.message.slice(envelopeMark().length);
	let entries;
	try {
		({ entries } = decodeEnvelope(envelope));
	} catch (err) {
		if (err instanceof LuauScriptError) {
			return { entry: { jestOutput: envelope }, runnerTimedOut: false };
		}

		throw new MissingGapRecordError(
			`r-engine job ${id} returned an envelope that cannot be read: ${errorMessage(err)}`,
		);
	}

	const [first] = entries;
	if (first === undefined) {
		throw new MissingGapRecordError(`r-engine job ${id} returned an envelope with no entry`);
	}

	const { jobIndex: _jobIndex, timedOut: isTimedOut, ...entry } = first;
	return { entry, runnerTimedOut: isTimedOut === true };
}

function findEnvelope(output: Summary["output"]): Summary["output"][number] | undefined {
	return output.find(
		({ kind, message }) => kind === "print" && message.startsWith(envelopeMark()),
	);
}

function missingEnvelope(id: string, summary: Summary): MissingGapRecordError {
	const errors = summary.output
		.filter(({ kind }) => kind === "error")
		.map(({ message }) => `\n${message}`)
		.join("");
	return new MissingGapRecordError(
		`r-engine ran job ${id} to status ${summary.status} with no result envelope: ` +
			`${summary.failure ?? ""}${errors}`,
	);
}

function stopReason(
	result: BatchResult,
	resultLine: Summary["output"][number] | undefined,
): string | undefined {
	if (
		result?.code === WALL_TIMEOUT_EXIT_CODE ||
		result?.code === SCRIPT_TIMEOUT_EXIT_CODE ||
		(resultLine === undefined && (result?.summary?.script_timeouts ?? 0) > 0)
	) {
		return defaultTimeoutReason();
	}

	return resultLine === undefined && result?.summary?.status === "yielded"
		? "Did not finish in the run's simulated time"
		: undefined;
}

function missingSummary(id: string, result: BatchResult): MissingGapRecordError {
	const reason =
		result === undefined ? "" : ` (exit ${result.code.toString()}): ${result.error ?? ""}`;
	return new MissingGapRecordError(`r-engine gave job ${id} no summary${reason}`);
}

function readJobResult(
	result: BatchResult,
	{ job, jobIndex, prefix }: { job: ProjectJob; jobIndex: number; prefix: string },
): Pick<RawBackendEntry, "entry" | "gaps" | "hostTime" | "timing"> {
	const id = jobIndex.toString();
	const summary = result?.summary;
	const resultLine = findEnvelope(summary?.output ?? []);
	const stop = stopReason(result, resultLine);
	const progress = readJobProgress(prefix, summary?.output ?? []);
	checkGapCounts(progress.gaps, { id, unemulated: summary?.unemulated ?? [] });
	const decoded = decodeEntry(id, resultLine);
	if (stop !== undefined || decoded?.runnerTimedOut === true) {
		assert(job.runtimeTestPaths !== undefined, "the batch job has runtime test paths");
		return timedOutJob({
			entry: decoded?.entry,
			paths: job.runtimeTestPaths,
			progress,
			reason: stop,
		});
	}

	if (decoded === undefined) {
		throw summary === undefined ? missingSummary(id, result) : missingEnvelope(id, summary);
	}

	const { fileIntervals, gaps, hostTime } = progress;
	return {
		entry: decoded.entry,
		gaps,
		...(hostTime === undefined ? {} : { hostTime }),
		...(fileIntervals === undefined ? {} : { timing: { fileIntervals, kind: "file-group" } }),
	};
}

function noBatchResult(
	{ exitCode, stderr }: RengineBatchOutput,
	reason: string,
): MissingGapRecordError {
	const printed = stderr.trimEnd();
	const detail = printed === "" ? "" : `\n${printed}`;
	return new MissingGapRecordError(
		`r-engine printed no batch result (exit ${String(exitCode)}): ${reason}${detail}`,
	);
}

function parseBatch(output: RengineBatchOutput): typeof batchSchema.infer {
	let batch;
	try {
		batch = batchSchema(JSON.parse(output.stdout));
	} catch (err) {
		throw noBatchResult(output, errorMessage(err));
	}

	if (batch instanceof type.errors) {
		throw noBatchResult(output, batch.summary);
	}

	return batch;
}
