export function chain(value: number) {
	if (value > 2) {
		return "big";
	} else if (value > 1) {
	} else {
		return "small";
	}
	return "middle";
}

export function open(value: number, check: () => boolean) {
	if (value > 0) {
		return 1;
	} else if (check()) {
		return 2;
	}
	return 0;
}

export function pick(flag: boolean, left: () => number, right: () => number) {
	return flag ? left() : right();
}

export function both(left: () => unknown, right: () => unknown) {
	return left() && right();
}

export function either(left: () => unknown, right: () => unknown) {
	return left() || right();
}

export function coalesce(left: () => unknown, middle: () => unknown, right: () => unknown) {
	return left() ?? middle() ?? right();
}

interface Holder {
	inner?: { value?: number };
	method?: (argument: unknown) => unknown;
}

export function property(holder?: Holder) {
	return holder?.inner?.value;
}

export function index(list: Array<number> | undefined, at: number) {
	return list?.[at];
}

export function call(holder: Holder | undefined, argument: () => unknown) {
	return holder?.method?.(argument());
}

export function assign(start: unknown, fallback: () => unknown) {
	let value = start;
	value ||= fallback();
	let other = start;
	other &&= fallback();
	let last = start;
	last ??= fallback();
	return [value, other, last];
}

export function assignField(holder: { field?: unknown }, fallback: () => unknown) {
	holder.field ??= fallback();
	return holder.field;
}

export function parameter(value: unknown = 7, other: unknown = value) {
	return [value, other];
}

export function destructure(input: { first?: unknown; second?: unknown }, make: (name: string) => unknown) {
	const { first = make("first"), second = make("second") } = input;
	return [first, second];
}

export function stacked(value: string, shared: () => void, other: () => void) {
	switch (value) {
		case "a":
		case "b":
			shared();
			break;
		case "c":
		default:
			other();
	}
}

export function computed(value: string, label: () => string) {
	switch (value) {
		case "a":
			return 1;
		case label():
			return 2;
	}
	return 0;
}

export function loop(items: Array<number>) {
	let sum = 0;
	for (const item of items) {
		if (item > 0) {
			sum += item;
		}
	}
	while (sum > 10) {
		sum -= 10;
	}
	return sum;
}
