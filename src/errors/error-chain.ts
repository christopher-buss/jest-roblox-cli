import { PermissionError, PollTimeoutError } from "@bedrock-rbx/ocale";

import { plural } from "../terminal/plural.ts";

export interface ChainEntry {
	readonly name: string;
	readonly code?: string | undefined;
	readonly details?: string | undefined;
	readonly errno?: string | undefined;
	readonly message: string;
	readonly method?: string | undefined;
	readonly requiredScopes?: ReadonlyArray<string> | undefined;
	readonly statusCode?: number | undefined;
	readonly syscall?: string | undefined;
	readonly url?: string | undefined;
}

interface ErrorDetails extends Error {
	readonly code?: unknown;
	readonly details?: unknown;
	readonly errno?: unknown;
	readonly method?: unknown;
	readonly statusCode?: unknown;
	readonly syscall?: unknown;
	readonly url?: unknown;
}

const MAX_DEPTH = 5;

export function isPollTimeout(err: unknown): boolean {
	return errorChain(err).some((entry) => entry instanceof PollTimeoutError);
}

export function walkErrorChain(err: unknown): Array<ChainEntry> {
	const entries: Array<ChainEntry> = [];
	for (const current of errorChain(err)) {
		const details: ErrorDetails = current;
		entries.push({
			name: current.constructor.name,
			code: readStringDetail(details.code),
			details: readDetails(details.details),
			errno: readStringDetail(details.errno),
			message: current.message,
			method: readStringDetail(details.method),
			requiredScopes: current instanceof PermissionError ? current.requiredScopes : undefined,
			statusCode: readNumberDetail(details.statusCode),
			syscall: readStringDetail(details.syscall),
			url: readStringDetail(details.url),
		});
	}

	return entries;
}

export function formatMissingScopes(scopes: ReadonlyArray<string>): string {
	if (scopes.length === 0) {
		return "API key has insufficient scopes. Add via Creator Dashboard.";
	}

	const joined = scopes.join(", ");
	return `API key missing ${plural(scopes.length, "scope")} ${joined}. Add via Creator Dashboard.`;
}

function errorChain(err: unknown): Array<Error> {
	const chain: Array<Error> = [];
	let current = err;
	while (current instanceof Error && chain.length < MAX_DEPTH) {
		chain.push(current);
		current = current.cause;
	}

	return chain;
}

function readDetails(value: unknown): string | undefined {
	return typeof value === "string" ? value : JSON.stringify(value);
}

function readNumberDetail(value: unknown): number | undefined {
	return typeof value === "number" ? value : undefined;
}

function readStringDetail(value: unknown): string | undefined {
	if (typeof value === "string") {
		return value;
	}

	if (typeof value === "number") {
		return String(value);
	}

	return undefined;
}
