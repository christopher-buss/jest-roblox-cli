import { stripTsExtension } from "./extensions.ts";

const TEST_SUFFIX = "(spec|test)";
const TYPE_TEST_SUFFIX = String.raw`\.${TEST_SUFFIX}-d`;

const TS_TYPE_TEST_PATTERN = new RegExp(String.raw`${TYPE_TEST_SUFFIX}\.ts$`);
const LUAU_TYPE_TEST_PATTERN = new RegExp(String.raw`${TYPE_TEST_SUFFIX}\.luau$`);
const STRIPPED_TYPE_TEST_PATTERN = new RegExp(`${TYPE_TEST_SUFFIX}$`);
const RUNTIME_TEST_PATTERN = new RegExp(String.raw`\.${TEST_SUFFIX}\.(ts|luau)$`);
const TEST_MARKER_PATTERN = new RegExp(String.raw`\.${TEST_SUFFIX}(?:-d)?(\.[^./]+)$`);
const LUAU_TEST_PATTERN = new RegExp(String.raw`\.${TEST_SUFFIX}\.luau?$`);

const TYPE_TEST_IGNORE_PATTERN = `${TYPE_TEST_SUFFIX}$`;

export function sourceTwinOf(filePath: string): string {
	return filePath.replace(TEST_MARKER_PATTERN, "$2");
}

export function isLuauTestFile(filePath: string): boolean {
	return LUAU_TEST_PATTERN.test(filePath);
}

export function isLuauTypeTestFile(filePath: string): boolean {
	return LUAU_TYPE_TEST_PATTERN.test(filePath);
}

export function isTypeTestFile(filePath: string): boolean {
	return TS_TYPE_TEST_PATTERN.test(filePath) || isLuauTypeTestFile(filePath);
}

export function toTypeTestPattern(pattern: string): string {
	return pattern.replace(RUNTIME_TEST_PATTERN, ".$1-d.$2");
}

export function toRobloxTestMatch(patterns: ReadonlyArray<string>): Array<string> {
	return patterns
		.map((pattern) => stripTsExtension(pattern))
		.filter((pattern) => !STRIPPED_TYPE_TEST_PATTERN.test(pattern));
}

export function toRobloxTestPathIgnorePatterns(patterns: ReadonlyArray<string>): Array<string> {
	return [...new Set([...patterns, TYPE_TEST_IGNORE_PATTERN])];
}
