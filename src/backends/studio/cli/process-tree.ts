import { type } from "arktype";
import * as path from "node:path";
import process from "node:process";

import type { ChildProcessRunner } from "../../../utils/child-process.ts";
import { windowsSystemTool } from "../../../utils/windows-system-tool.ts";

// cspell:ignore pgid
const COMMAND_TIMEOUT_MS = 3000;
const NO_SUCH_PROCESS = /no such process/iu;
const PROCESS_PREFIX = /^(\d+) +(\d+) +(\d+) +[^Z\s]\S* +(?=\S)/u;
const TASKKILL_PID = /\d+/u;
const taskkillErrorSchema = type({ "status?": "number | null", "stdout?": "string" });

export interface ProcessRow {
	command: string;
	group: number;
	parent: number;
	pid: number;
}

type LineWriter = (line: string) => void;

interface PosixStudioTarget {
	childProcess: ChildProcessRunner;
	hasOwnGroup: boolean;
	isDirectChildRunning: boolean;
	pid: number;
	studioPath: string;
}

interface KilledProcesses {
	ended: ReadonlyArray<number>;
	firstPass: ReadonlyMap<number, ProcessRow>;
	shouldTrackGroup: boolean;
}

export function killWindowsStudio(
	childProcess: ChildProcessRunner,
	{
		environment,
		pid,
		studioPath,
		writeLine = writeStderrLine,
	}: Pick<PosixStudioTarget, "pid" | "studioPath"> & {
		readonly environment: NodeJS.ProcessEnv;
		readonly writeLine?: LineWriter | undefined;
	},
): void {
	try {
		const output = childProcess.execFileSync(
			windowsSystemTool(environment, "taskkill.exe"),
			[
				"/PID",
				pid.toString(),
				"/FI",
				`IMAGENAME eq ${path.win32.basename(studioPath)}`,
				"/T",
				"/F",
			],
			{ encoding: "latin1", stdio: "pipe", timeout: COMMAND_TIMEOUT_MS, windowsHide: true },
		);
		reportWindowsOutput(output, writeLine);
	} catch (err) {
		reportWindowsFailure(err, { pid, writeLine });
	}
}

export function sendKill(childProcess: ChildProcessRunner, target: number): boolean {
	try {
		childProcess.execFileSync("/bin/kill", ["-KILL", "--", target.toString()], {
			encoding: "utf8",
			stdio: "pipe",
			timeout: COMMAND_TIMEOUT_MS,
			windowsHide: true,
		});
		return true;
	} catch (err) {
		reportKillFailure(target, err);
		return false;
	}
}

export function readProcesses(childProcess: ChildProcessRunner): Array<ProcessRow> | undefined {
	try {
		const output = childProcess.execFileSync(
			"/bin/ps",
			["-ww", "-axo", "pid=,ppid=,pgid=,state=,command="],
			{ encoding: "utf8", stdio: "pipe", timeout: COMMAND_TIMEOUT_MS, windowsHide: true },
		);
		return output.split("\n").flatMap(parseProcessLine);
	} catch (err) {
		process.stderr.write(`studio-cli: Could not list Studio processes. ${String(err)}\n`);
		return undefined;
	}
}

export function namesExecutable(command: string, executable: string): boolean {
	return command === executable || command.startsWith(`${executable} `);
}

export function killPosixStudio(target: PosixStudioTarget): void {
	const { childProcess, hasOwnGroup, isDirectChildRunning, pid, studioPath } = target;
	const snapshot = readProcesses(childProcess);
	const rows = snapshot ?? [];
	const studio = rows.find((row) => row.pid === pid);
	if (studio !== undefined && !namesExecutable(studio.command, studioPath)) {
		reportUnexpectedStudio(studio);
		return;
	}

	const canKillGroup =
		snapshot === undefined
			? isDirectChildRunning
			: studio?.group === pid || (hasOwnGroup && rows.some((row) => row.group === pid));
	const hasStoppedGroup = canKillGroup && sendKill(childProcess, -pid);
	const attached = findAttachedProcesses(target, {
		roots: [pid],
		rows,
		shouldTrackGroup: canKillGroup,
	});
	const ended = killListedProcesses(target, { attached, hasStoppedGroup, rows });
	const firstPass = new Map(
		rows.filter((row) => attached.has(row.pid)).map((row) => [row.pid, row]),
	);
	ended.push(...killRemaining(target, { ended, firstPass, shouldTrackGroup: canKillGroup }));

	if (snapshot === undefined) {
		reportUnlistedStudio(pid, { ended, hasStoppedGroup });
	}

	reportEnded(ended, writeStderrLine);
}

function writeStderrLine(line: string): void {
	process.stderr.write(`${line}\n`);
}

function reportEnded(ended: ReadonlyArray<number>, writeLine: LineWriter): void {
	if (ended.length > 0) {
		writeLine(`studio-cli: Terminated PIDs ${ended.join(", ")}.`);
	}
}

function reportWindowsOutput(output: string, writeLine: LineWriter): void {
	const ended = output.split("\n").flatMap((line) => TASKKILL_PID.exec(line) ?? []);
	reportEnded(ended.map(Number), writeLine);
}

function reportWindowsFailure(
	error: unknown,
	{ pid, writeLine }: { pid: number; writeLine: LineWriter },
): void {
	const failure = taskkillErrorSchema(error);
	if (failure instanceof type.errors) {
		writeLine(`studio-cli: taskkill failed for Studio PID ${pid.toString()}.`);
		return;
	}

	if (failure.stdout !== undefined) {
		reportWindowsOutput(failure.stdout, writeLine);
	}

	writeLine(
		`studio-cli: taskkill could not stop the full process tree for Studio PID ${pid.toString()} (status ${String(failure.status ?? "unavailable")}).`,
	);
}

function reportKillFailure(target: number, error: unknown): void {
	if (error instanceof Error && NO_SUCH_PROCESS.test(error.message)) {
		return;
	}

	process.stderr.write(
		`studio-cli: Could not terminate process target ${target.toString()}. ${String(error)}\n`,
	);
}

function parseProcessLine(line: string): Array<ProcessRow> {
	const trimmed = line.trimStart();
	const fields = PROCESS_PREFIX.exec(trimmed);
	if (fields === null) {
		// https://man7.org/linux/man-pages/man1/procps.1.html#PROCESS_STATE_CODES
		return [];
	}

	const [prefix, pid, parent, group] = fields;
	return [
		{
			command: trimmed.slice(prefix.length),
			group: Number(group),
			parent: Number(parent),
			pid: Number(pid),
		},
	];
}

function killListedProcesses(
	{ childProcess, pid }: PosixStudioTarget,
	{
		attached,
		hasStoppedGroup,
		rows,
	}: {
		attached: ReadonlySet<number>;
		hasStoppedGroup: boolean;
		rows: ReadonlyArray<ProcessRow>;
	},
): Array<number> {
	return rows
		.filter((row) => {
			return (
				(hasStoppedGroup && row.group === pid) ||
				(attached.has(row.pid) && sendKill(childProcess, row.pid))
			);
		})
		.map((row) => row.pid);
}

function reportUnlistedStudio(
	pid: number,
	{
		ended,
		hasStoppedGroup,
	}: {
		ended: ReadonlyArray<number>;
		hasStoppedGroup: boolean;
	},
): void {
	if (hasStoppedGroup) {
		process.stderr.write(`studio-cli: Terminated process group ${pid.toString()}.\n`);
	} else if (!ended.includes(pid)) {
		process.stderr.write(`studio-cli: Studio PID ${pid.toString()} was not stopped.\n`);
	}
}

function reportUnexpectedStudio({ command, pid }: ProcessRow): void {
	process.stderr.write(
		`studio-cli: Studio PID ${pid.toString()} was not stopped. Unexpected command: ${command}\n`,
	);
}

function namesStudioPid(command: string, pid: number): boolean {
	const argumentsWithEnd = `${command} `;
	return (
		argumentsWithEnd.includes(` --annotation=PID=${pid.toString()} `) ||
		argumentsWithEnd.includes(` --studioPid ${pid.toString()} `)
	);
}

function addDescendants(attached: Set<number>, rows: ReadonlyArray<ProcessRow>): void {
	for (const row of rows) {
		if (attached.has(row.pid) || !attached.has(row.parent)) {
			continue;
		}

		attached.add(row.pid);
		addDescendants(attached, rows);
	}
}

function findAttachedProcesses(
	{ pid, studioPath }: PosixStudioTarget,
	{
		roots,
		rows,
		shouldTrackGroup,
	}: {
		roots: Iterable<number>;
		rows: ReadonlyArray<ProcessRow>;
		shouldTrackGroup: boolean;
	},
): Set<number> {
	const attached = new Set(roots);
	const crashHandler = path.posix.join(path.posix.dirname(studioPath), "RobloxCrashHandler");
	for (const row of rows) {
		if (
			(shouldTrackGroup && row.group === pid) ||
			(namesExecutable(row.command, crashHandler) && namesStudioPid(row.command, pid))
		) {
			attached.add(row.pid);
		}
	}

	addDescendants(attached, rows);
	return attached;
}

function matchesFirstPass(row: ProcessRow, previous: ProcessRow | undefined): boolean {
	return (
		previous !== undefined &&
		row.command === previous.command &&
		row.parent === previous.parent &&
		row.group === previous.group
	);
}

function killRemaining(
	target: PosixStudioTarget,
	{ ended, firstPass, shouldTrackGroup }: KilledProcesses,
): Array<number> {
	const { childProcess, pid, studioPath } = target;
	const rows = readProcesses(childProcess);
	if (rows === undefined) {
		return [];
	}

	const studio = rows.find((row) => row.pid === pid);
	if (studio !== undefined && !namesExecutable(studio.command, studioPath)) {
		return [];
	}

	const roots = rows
		.filter((row) => row === studio || matchesFirstPass(row, firstPass.get(row.pid)))
		.map((row) => row.pid);
	const candidates = findAttachedProcesses(target, { roots, rows, shouldTrackGroup });
	return rows
		.filter((row) => {
			return (
				!ended.includes(row.pid) &&
				candidates.has(row.pid) &&
				sendKill(childProcess, row.pid)
			);
		})
		.map((row) => row.pid);
}
