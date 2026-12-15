import { createFakeChild, type FakeChild } from "@isentinel/dev-vitest-utils";
import type { runJestRobloxAsync } from "@isentinel/jest-roblox/api";
import { fromAny } from "@total-typescript/shoehorn";

import { type } from "arktype";
import type { Buffer } from "node:buffer";

export interface FakeJob {
	readonly code?: number;
	readonly jestOutput?: string;
	readonly noSummary?: true;
	readonly output?: ReadonlyArray<{ kind: string; message: string }>;
}

export interface FakeRengine {
	readonly childProcess: ChildProcessRunner;
	readonly requests: Array<BatchRequest>;
}

type ChildProcessRunner = NonNullable<
	Parameters<typeof runJestRobloxAsync>[0]["seams"]
>["childProcess"];

type ExecFileCallback = (error: Error | null, stdout: string, stderr: string) => void;

const batchRequestSchema = type({ jobs: type({ args: "string[]", harness: "string" }).array() });
const MISSING_SUFFIX = / is not emulated$/u;
const PROGRESS_PREFIX = /"runnerTestProgress":"([^"]+)"/;
const PRINTED_MARK = /print\("([^"]+)" \.\./;

type BatchRequest = typeof batchRequestSchema.infer;

export function createFakeRengine({
	jobs,
	version,
	writeFile,
}: {
	jobs: ReadonlyArray<FakeJob>;
	version: string;
	writeFile: (path: string, contents: string) => void;
}): FakeRengine {
	const requests: Array<BatchRequest> = [];
	const childProcess = fromAny<ChildProcessRunner, unknown>({
		execFile: buildRojo(writeFile),
		execFileSync: (_command: string, args: ReadonlyArray<string>) => {
			if (args.join(" ") !== "--version") {
				throw new Error(`The fake cannot run r-engine ${args.join(" ")}`);
			}

			return `${version}\n`;
		},
		spawn: (_command: string, args: ReadonlyArray<string>) => {
			if (args.join(" ") !== "run --batch -") {
				throw new Error(`The fake cannot spawn r-engine ${args.join(" ")}`);
			}

			return spawnBatch(jobs, requests);
		},
	});
	return { childProcess, requests };
}

function buildRojo(writeFile: (path: string, contents: string) => void) {
	return (
		command: string,
		args: ReadonlyArray<string>,
		_options: unknown,
		callback: ExecFileCallback,
	) => {
		const output = args[args.indexOf("-o") + 1];
		if (command !== "rojo" || output === undefined) {
			throw new Error(`The fake cannot run ${command} ${args.join(" ")}`);
		}

		writeFile(output, "place");
		callback(null, "", "");
	};
}

function readMark(harness: string | undefined): string {
	const mark = PRINTED_MARK.exec(harness ?? "")?.[1];
	if (mark === undefined) {
		throw new Error("The harness prints no envelope mark");
	}

	return mark;
}

function envelopeOutput(
	job: FakeJob,
	{ index, mark }: { index: number; mark: string },
): Array<object> {
	if (job.jestOutput === undefined) {
		return [];
	}

	const envelope = JSON.stringify({ entries: [{ jestOutput: job.jestOutput, jobIndex: index }] });
	return [{ kind: "print", message: mark + envelope, time: 0 }];
}

function toResult(job: FakeJob, at: { index: number; mark: string; prefix: string }): object {
	const id = at.index.toString();
	if (job.noSummary === true) {
		return { id, code: 101, error: "r-engine panicked" };
	}

	const counts = new Map<string, number>();
	const output = (job.output ?? []).map((line) => {
		if (line.kind === "progress") {
			return { kind: "print", message: at.prefix + line.message };
		}

		if (line.kind === "missing") {
			const member = line.message.replace(MISSING_SUFFIX, "");
			counts.set(member, (counts.get(member) ?? 0) + 1);
		}

		return line;
	});
	return {
		id,
		code: job.code ?? 0,
		summary: {
			output: [...output, ...envelopeOutput(job, at)],
			status: "ok",
			unemulated: Array.from(counts, ([member, count]) => ({ count, member })),
		},
		wallSeconds: 0,
	};
}

function spawnBatch(jobs: ReadonlyArray<FakeJob>, requests: Array<BatchRequest>): FakeChild {
	const child = createFakeChild();
	const input: Array<string> = [];
	child.stdin.on("data", (chunk: Buffer) => {
		input.push(chunk.toString());
	});
	child.stdin.on("end", () => {
		const request = batchRequestSchema.assert(JSON.parse(input.join("")));
		requests.push(request);
		const results = request.jobs.map(({ harness }, index) => {
			const prefix = PROGRESS_PREFIX.exec(harness)?.[1];
			if (prefix === undefined) {
				throw new Error("The harness has no test progress prefix");
			}

			return toResult(jobs[index] ?? { noSummary: true }, {
				index,
				mark: readMark(harness),
				prefix,
			});
		});
		child.stdout.on("end", () => {
			child.emit("close", 0);
		});
		child.stdout.end(JSON.stringify({ results }));
		child.stderr.end();
	});
	return child;
}
