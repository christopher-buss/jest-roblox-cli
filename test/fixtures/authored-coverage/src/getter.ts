export function andAssign(holder: { [key: string]: unknown }, key: string, right: () => unknown) {
	holder[key] &&= right();
}

export function orAssign(holder: { [key: string]: unknown }, key: string, right: () => unknown) {
	holder[key] ||= right();
}
