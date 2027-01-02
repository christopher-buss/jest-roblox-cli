interface Fetch {
	readonly id: string;
	readonly status: string;
}

interface Evidence {
	readonly fetched: Array<string>;
}

export function guardThenInline(value: unknown, max: number) {
	return typeIs(value, "number") && value >= 1 && value <= max;
}

export function inlineThenGuard(evidence: Evidence, fetch: Fetch) {
	return fetch.id !== "" && fetch.status === "Success" && !evidence.fetched.includes(fetch.id);
}

export function orInlineThenGuard(evidence: Evidence, fetch: Fetch) {
	return fetch.id === "" || fetch.status !== "Success" || evidence.fetched.includes(fetch.id);
}

export function ifInlineThenGuard(evidence: Evidence, fetch: Fetch) {
	if (fetch.id !== "" && fetch.status === "Success" && !evidence.fetched.includes(fetch.id)) {
		return 1;
	}

	return 0;
}

export function inlineGuardInline(evidence: Evidence, fetch: Fetch, max: number) {
	return (
		fetch.id !== "" &&
		fetch.status === "Success" &&
		!evidence.fetched.includes(fetch.id) &&
		typeIs(max, "number") &&
		max >= 1 &&
		max <= 10
	);
}

export function guardInlineGuard(evidence: Evidence, fetch: Fetch, value: unknown) {
	return (
		typeIs(value, "number") &&
		value >= 1 &&
		value <= 10 &&
		!evidence.fetched.includes(fetch.id)
	);
}

export function nestedRight(value: unknown, max: number) {
	return typeIs(value, "number") && (value >= 1 && value <= max);
}

export function nestedFirst(evidence: Evidence, fetch: Fetch, a: boolean, b: boolean) {
	return (a && b) && !evidence.fetched.includes(fetch.id);
}

export function nestedCall(value: unknown, a: boolean, b: boolean) {
	return typeIs(value, "number") && value >= 1 && identity(a && b);
}

function identity(value: boolean) {
	return value;
}

export function ifGuardThenInline(value: unknown, max: number) {
	if (typeIs(value, "number") && value >= 1 && value <= max) {
		return 1;
	}

	return 0;
}
