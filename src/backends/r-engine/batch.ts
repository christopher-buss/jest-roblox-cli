import { type } from "arktype";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { DEFAULT_CONFIG } from "../../config/resolved-config.ts";
import type { GapRecord } from "../../gaps/gaps.ts";
import { LuauScriptError } from "../../jest-output/luau-script-error.ts";
import type { EnvelopeEntry } from "../../protocol/envelope.ts";
import { TestProgress, testProgressPrefix } from "../../protocol/test-progress.ts";
import { indexArgv } from "../../runner-payload/jest-argv.ts";
import { generateTestScript } from "../../runner-payload/test-script.ts";
import { errorMessage } from "../../utils/error-message.ts";
import { MissingGapRecordError } from "../../utils/infrastructure-failure.ts";
import { decodeEnvelope } from "../envelope.ts";
import type { ProjectJob, RawBackendEntry } from "../interface.ts";
import { readJobProgress } from "./job-progress.ts";
import type { RengineBatchOutput } from "./process.ts";
import { timedOutJob } from "./timeout.ts";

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
		const { runnerTimeoutMs, ...jestArgv } = job.argv;
		const wallSeconds = (runnerTimeoutMs ?? DEFAULT_CONFIG.projectTimeout) / 1000;
		const argv = { ...indexArgv(jestArgv, index), [TestProgress.ConfigKey]: progressPrefix };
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
			harness: buildHarness(generateTestScript([argv])),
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

function decodeEntry(id: string, envelope: string): EnvelopeEntry {
	let entries;
	try {
		({ entries } = decodeEnvelope(envelope));
	} catch (err) {
		if (err instanceof LuauScriptError) {
			return { jestOutput: envelope };
		}

		throw new MissingGapRecordError(
			`r-engine job ${id} returned an envelope that cannot be read: ${errorMessage(err)}`,
		);
	}

	const [first] = entries;
	if (first === undefined) {
		throw new MissingGapRecordError(`r-engine job ${id} returned an envelope with no entry`);
	}

	const { jobIndex: _jobIndex, ...entry } = first;
	return entry;
}

function findEnvelope(output: Summary["output"]): Summary["output"][number] | undefined {
	return output.find(
		({ kind, message }) => kind === "print" && message.startsWith(envelopeMark()),
	);
}

function readTimedOut(
	id: string,
	{
		job,
		prefix,
		reason,
		resultLine,
		summary,
	}: {
		job: ProjectJob;
		prefix: string;
		reason: string;
		resultLine: Summary["output"][number] | undefined;
		summary: Summary | undefined;
	},
): Pick<RawBackendEntry, "entry" | "gaps" | "hostTime"> {
	assert(job.runtimeTestPaths !== undefined, "the batch job has runtime test paths");
	const progress = readJobProgress(prefix, summary?.output ?? []);
	if (summary !== undefined) {
		checkGapCounts(progress.gaps, { id, unemulated: summary.unemulated ?? [] });
	}

	return timedOutJob({
		entry:
			resultLine === undefined
				? undefined
				: decodeEntry(id, resultLine.message.slice(envelopeMark().length)),
		paths: job.runtimeTestPaths,
		progress,
		reason,
	});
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
	result: (typeof batchSchema.infer.results)[number] | undefined,
	resultLine: Summary["output"][number] | undefined,
): string | undefined {
	if (
		result?.code === WALL_TIMEOUT_EXIT_CODE ||
		result?.code === SCRIPT_TIMEOUT_EXIT_CODE ||
		(resultLine === undefined && (result?.summary?.script_timeouts ?? 0) > 0)
	) {
		return "Timed out";
	}

	return resultLine === undefined && result?.summary?.status === "yielded"
		? "Did not finish in the run's simulated time"
		: undefined;
}

function readJobResult(
	result: (typeof batchSchema.infer.results)[number] | undefined,
	{ job, jobIndex, prefix }: { job: ProjectJob; jobIndex: number; prefix: string },
): Pick<RawBackendEntry, "entry" | "gaps" | "hostTime"> {
	const id = jobIndex.toString();
	const summary = result?.summary;
	const resultLine = findEnvelope(summary?.output ?? []);
	const stop = stopReason(result, resultLine);
	if (stop !== undefined) {
		return readTimedOut(id, { job, prefix, reason: stop, resultLine, summary });
	}

	if (summary === undefined) {
		const reason =
			result === undefined ? "" : ` (exit ${result.code.toString()}): ${result.error ?? ""}`;
		throw new MissingGapRecordError(`r-engine gave job ${id} no summary${reason}`);
	}

	const { gaps, hostTime } = readJobProgress(prefix, summary.output);
	checkGapCounts(gaps, { id, unemulated: summary.unemulated ?? [] });
	if (resultLine === undefined) {
		throw missingEnvelope(id, summary);
	}

	return {
		entry: decodeEntry(id, resultLine.message.slice(envelopeMark().length)),
		gaps,
		...(hostTime === undefined ? {} : { hostTime }),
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
