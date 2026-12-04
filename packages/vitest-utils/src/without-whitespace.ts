/**
 * Drops every whitespace run, so a check compares generated source with a
 * formatted copy of it by its tokens alone.
 *
 * @param source - The source text.
 * @returns The text without whitespace.
 */
export function withoutWhitespace(source: string): string {
	return source.replaceAll(/\s/g, "");
}
