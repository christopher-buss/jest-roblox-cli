export function plural(count: number, noun: readonly [string, string] | string): string {
	const [singular, pluralForm] = typeof noun === "string" ? [noun, `${noun}s`] : noun;
	return count === 1 ? singular : pluralForm;
}
