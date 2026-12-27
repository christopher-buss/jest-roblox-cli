import assert from "node:assert/strict";

const [DEFAULT_BINARY, VERSION_FLAG] = ["lute", "--version"] as const;
const SHARED_VARIABLE = "LUTE_PATH";
const SUPPORTED_MAJOR = 1;
const VERSION_PATTERN = /^v?(\d+)\.\d+\.\d+(?:-[\w.]+)?$/;
const VERSION_TIMEOUT = 30_000;

/** A config key that can hold the path of lute. */
export interface ConfiguredLute {
	/** The key, as the user writes it. */
	readonly key: string;
	/** The value of the key, if any. */
	readonly path: string | undefined;
}

/** Where a tool looks for lute. */
export interface LuteSearch {
	/** The tool's config key for the path, and its value. */
	readonly configured?: ConfiguredLute;
	/** The variables of the process. */
	readonly environment: Readonly<Record<string, string | undefined>>;
	/** The tool's own variable, which it reads before `LUTE_PATH`. */
	readonly variable?: string;
}

/** Where a tool looks for lute, and why it needs one. */
export interface LuteRequest extends LuteSearch {
	/** What needs lute. An error starts with this text. */
	readonly purpose: string;
}

/** The lute executable of a tool. */
export interface LuteBinary {
	/** The path, or the name to find on `PATH`. */
	readonly path: string;
	/** What the user can set to name another executable. */
	readonly setting: string;
}

/** An executable to check, and why the tool needs it. */
export interface LuteCheck {
	/** The executable that {@link findLute} gave. */
	readonly binary: LuteBinary;
	/** What needs lute. An error starts with this text. */
	readonly purpose: string;
}

/** The limits of a program that runs to its end. */
export interface RunSyncOptions {
	/** Makes stdout a string. */
	readonly encoding: "utf-8";
	/** The largest stdout, in bytes. */
	readonly maxBuffer?: number;
	/** The time limit, in ms. */
	readonly timeout: number;
	/** Opens no console window. */
	readonly windowsHide: true;
}

/** Runs a program to its end and gives its stdout. */
export type RunSync = (
	file: string,
	args: ReadonlyArray<string>,
	options: RunSyncOptions,
) => string;

/** The end of a version command. */
export interface VersionRun {
	/** Why the command failed, if it did. */
	readonly error: Error | null;
	/** What the command printed. */
	readonly stdout: string;
}

/**
 * Finds lute: the configured path, then the tool's variable, then `LUTE_PATH`,
 * then `lute` on `PATH`. An empty value counts as not set.
 *
 * @param search - Where the tool looks.
 * @returns The executable, which can be absent or of another version.
 */
export function findLute({ configured, environment, variable }: LuteSearch): LuteBinary {
	const setting = configured?.key ?? variable ?? SHARED_VARIABLE;
	const variables = variable === undefined ? [SHARED_VARIABLE] : [variable, SHARED_VARIABLE];
	const values = [configured?.path, ...variables.map((name) => environment[name])];
	const found = values.find((value) => value !== undefined && value !== "");
	return { path: found ?? DEFAULT_BINARY, setting };
}

/**
 * Finds lute and checks that it is a version these tools support.
 *
 * @param search - Where the tool looks, and the text that starts an error.
 * @param run - Runs the version command.
 * @returns The path of the executable.
 * @throws When lute is absent, does not run or has another major version.
 */
export function resolveLute({ purpose, ...search }: LuteRequest, run: RunSync): string {
	const check = { binary: findLute(search), purpose };
	assertSupported(readVersion(check, run), check);
	return check.binary.path;
}

/**
 * Checks an executable that {@link findLute} gave, and does not block.
 *
 * @param check - The executable and the text that starts an error.
 * @param run - Runs the version command with a time limit.
 * @rejects When lute is absent, does not run or has another major version.
 */
export async function checkLuteAsync(
	check: LuteCheck,
	run: (file: string, args: Array<string>) => Promise<VersionRun>,
): Promise<void> {
	const { error, stdout } = await run(check.binary.path, [VERSION_FLAG]);
	if (error !== null) {
		throw failedRun(check, error);
	}

	assertSupported(stdout, check);
}

function isTimeout(error: Error): boolean {
	return (
		("killed" in error && error.killed === true) ||
		("code" in error && error.code === "ETIMEDOUT")
	);
}

function describeFailure(path: string, error: Error): string {
	if ("code" in error && error.code === "ENOENT") {
		return `"${path}" was not found`;
	}

	return isTimeout(error)
		? `"${path} ${VERSION_FLAG}" did not finish in time`
		: `"${path} ${VERSION_FLAG}" failed: ${error.message}`;
}

function unusable(
	{ binary, purpose }: LuteCheck,
	{ cause, fault }: { cause?: Error; fault: string },
): Error {
	const needed = `lute ${String(SUPPORTED_MAJOR)}.x`;
	return new Error(
		`${purpose} needs ${needed}, but ${fault}. Install ${needed} (https://github.com/luau-lang/lute) or set ${binary.setting} to its path.`,
		{ cause },
	);
}

function failedRun(check: LuteCheck, error: Error): Error {
	return unusable(check, { cause: error, fault: describeFailure(check.binary.path, error) });
}

function readVersion(check: LuteCheck, run: RunSync): string {
	try {
		return run(check.binary.path, [VERSION_FLAG], {
			encoding: "utf-8",
			timeout: VERSION_TIMEOUT,
			windowsHide: true,
		});
	} catch (err) {
		assert(err instanceof Error);
		throw failedRun(check, err);
	}
}

function isSupportedVersion(printed: string): boolean {
	const match = VERSION_PATTERN.exec(printed.slice(printed.lastIndexOf(" ") + 1));
	return match !== null && Number(match[1]) === SUPPORTED_MAJOR;
}

function assertSupported(stdout: string, check: LuteCheck): void {
	const printed = stdout.trim();
	if (!isSupportedVersion(printed)) {
		throw unusable(check, {
			fault: `"${check.binary.path} ${VERSION_FLAG}" printed "${printed}"`,
		});
	}
}
