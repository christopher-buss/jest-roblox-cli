declare function make(name: string): unknown;

export function middle(value: string, label: () => string) {
	switch (value) {
		case "a":
			return 10;
		default:
			return 30;
		case label():
			return 20;
	}
}

export function indexed(holder: { [key: string]: unknown }, key: string, fallback: () => unknown) {
	holder[key] &&= fallback();
	holder[key] ||= fallback();
	return holder[key];
}

export function memberAssign(holder: { field: unknown }) {
	holder.field &&= make("and");
	holder.field ||= make("or");
}
