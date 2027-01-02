export function nullishAssign(holder: { [key: string]: unknown }, key: string, right: () => unknown) {
	holder[key] ??= right();
}
