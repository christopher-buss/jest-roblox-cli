import { readSignInState } from "./sign-in-state.ts";

export type SignInEvent =
	| { readonly code: string; readonly expiresAt: number; readonly type: "sign-in-code" }
	| { readonly type: "expired" }
	| { readonly type: "signed-in" }
	| { readonly type: "timed-out" };

export interface SignInIo {
	readonly acquireGateAsync: (
		maxWaitMs: number,
		signal: AbortSignal,
	) => Promise<Disposable | Error>;
	readonly launchStudio: () => AsyncDisposable;
	readonly listLogs: () => ReadonlyArray<string>;
	readonly now: () => number;
	readonly readText: (file: string) => string;
	readonly sleepAsync: (ms: number) => Promise<void>;
}

export interface SignInTiming {
	readonly capMs: number;
	readonly pollMs: number;
	readonly startMs: number;
}

export const SIGN_IN_TIMING: SignInTiming = { capMs: 600_000, pollMs: 1000, startMs: 120_000 };

export interface SignInOptions {
	readonly io: SignInIo;
	readonly onEvent: (event: SignInEvent) => void;
	readonly signal: AbortSignal;
	readonly timing: SignInTiming;
}

export async function signInStudioAsync(options: SignInOptions): Promise<SignInEvent | undefined> {
	const { io, timing } = options;
	const capAt = io.now() + timing.capMs;
	using _gate = await acquireGateAsync(options, Math.min(timing.startMs, timing.capMs));
	if (options.signal.aborted) {
		return undefined;
	}

	const earlier = new Set(io.listLogs());
	await using _studio = io.launchStudio();
	const outcome = await followLogsAsync(options, { capAt, earlier });
	if (outcome !== undefined) {
		options.onEvent(outcome);
	}

	return outcome;
}

async function acquireGateAsync(
	{ io, signal }: SignInOptions,
	maxWaitMs: number,
): Promise<Disposable | undefined> {
	const gate = await io.acquireGateAsync(maxWaitMs, signal);
	if (gate instanceof Error) {
		if (signal.aborted) {
			return undefined;
		}

		throw gate;
	}

	return gate;
}

function readNewLogs(io: SignInIo, earlier: ReadonlySet<string>): string {
	return io
		.listLogs()
		.filter((file) => !earlier.has(file))
		.map((file) => io.readText(file))
		.join("\n");
}

function finalEvent({
	capAt,
	deadline,
	now,
	shownCode,
}: {
	readonly capAt: number;
	readonly deadline: number;
	readonly now: number;
	readonly shownCode: string | undefined;
}): SignInEvent | undefined {
	if (now >= deadline) {
		return { type: shownCode === undefined ? "timed-out" : "expired" };
	}

	return now >= capAt ? { type: "timed-out" } : undefined;
}

async function followLogsAsync(
	{ io, onEvent, signal, timing }: SignInOptions,
	{ capAt, earlier }: { readonly capAt: number; readonly earlier: ReadonlySet<string> },
): Promise<SignInEvent | undefined> {
	let deadline = io.now() + timing.startMs;
	let shownCode: string | undefined;
	for (;;) {
		await io.sleepAsync(timing.pollMs);
		if (signal.aborted) {
			return undefined;
		}

		const state = readSignInState(readNewLogs(io, earlier));
		if (state.kind === "signed-in") {
			return { type: "signed-in" };
		}

		if (state.kind === "code" && state.code !== shownCode) {
			shownCode = state.code;
			deadline = state.expiresAt;
			onEvent({ code: state.code, expiresAt: state.expiresAt, type: "sign-in-code" });
		}

		const end = finalEvent({ capAt, deadline, now: io.now(), shownCode });
		if (end !== undefined) {
			return end;
		}
	}
}
