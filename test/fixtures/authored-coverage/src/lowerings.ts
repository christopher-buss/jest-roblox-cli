declare function make(name: string): unknown;
declare function flag(): boolean;

export function declared(a: unknown) {
	const x = a ?? make("x");
	return x;
}

export function argument(a: unknown) {
	print(a ?? make("arg"), make("after"));
}

export function conditionLogical(a: unknown, b: unknown) {
	if (a && b) {
		return 1;
	}
	return 0;
}

export function booleans(a: boolean, b: boolean) {
	return a && flag() && b;
}

export function chainAnd(a: unknown, b: unknown, c: unknown) {
	return a && b && c;
}

export function mixed(a: unknown, b: unknown, c: unknown) {
	return (a && b) || c;
}

export function statementCall(holder?: { method(value: unknown): void }) {
	holder?.method(make("argument"));
}

export function nestedTernary(a: boolean, b: boolean) {
	return a ? make("a") : b ? make("b") : make("c");
}

export function liftedTernary(a: boolean, value?: { inner: unknown }) {
	return a ? value?.inner : make("else");
}

export function fallthrough(value: string) {
	switch (value) {
		case "a":
			make("a");
		case "b":
			make("b");
			break;
		case "c":
			make("c");
		default:
			make("default");
	}
}

export function noDefault(value: { kind: string }) {
	switch (value.kind) {
		case "a":
			return 1;
		case "b":
			return 2;
	}
	return 0;
}

export function patterns({ first = make("first") }: { first?: unknown }, [second = make("second")]: Array<unknown>) {
	return [first, second];
}

export function elseIfLifted(a: unknown, b?: { inner: unknown }) {
	if (a === 1) {
		return 1;
	} else if (b?.inner) {
		return 2;
	} else {
		return 3;
	}
}

export function forLoop(n: number) {
	let total = 0;
	for (let i = 0; i < n && flag(); i++) {
		total += i;
	}
	return total;
}

export function arrow(items: Array<{ value?: number }>) {
	return items.map((item) => item.value ?? 0);
}
