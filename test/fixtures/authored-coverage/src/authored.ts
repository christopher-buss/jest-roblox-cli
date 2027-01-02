export function nullish(value: unknown, rhs: () => unknown) {
	return value ?? rhs();
}

export function sameLine(first: () => void, value: unknown, rhs: () => unknown) {
	first(); return value ?? rhs();
}

export function declarators(f: () => number, g: () => number | undefined) {
	const a = f(), b = g() ?? 1;
	return a + b;
}

export function afterThrow(fail: () => void) {
	fail();
	return 1;
}

export class Fields {
	static failing = "";
	first = Fields.make("first"); second = Fields.make("second") ?? 0;
	static make(name: string): number | undefined {
		if (name === Fields.failing) {
			error(name);
		}
		return 1;
	}
}

export class Explicit {
	constructor() {}
}

export class Synthetic {}

export class ExplicitAfterField {
	value = Fields.make("explicit");
	constructor() {}
}

export function guarded(pick: string) {
	try {
		const left = () => {
			error("left");
		};
		if (pick === "left") left();
	} finally {
		const right = () => {};
		if (pick === "right") right();
	}
}

export function total(items: Array<number>) {
	let sum = 0;
	for (const item of items) {
		sum += item;
	}
	return sum;
}
