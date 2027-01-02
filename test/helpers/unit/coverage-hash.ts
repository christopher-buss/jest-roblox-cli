import { hashString } from "#src/file-system/hash.ts";

export { hashBuffer, hashFile, hashString } from "#src/file-system/hash.ts";

export function copyIgnoreHash(patterns: ReadonlyArray<string>): string {
	return hashString(JSON.stringify([...patterns].toSorted()));
}
