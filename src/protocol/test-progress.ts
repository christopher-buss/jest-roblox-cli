import { type Type, type } from "arktype";

export function testProgressPrefix(): string {
	return "@@jest-roblox-test-progress@@";
}

export const TestProgress = {
	ConfigKey: "runnerTestProgress",
	FileEnd: "file-end",
	FileResult: "file-result",
	FileStart: "file-start",
	TestEnd: "test-end",
	TestStart: "test-start",
} as const;

type TestProgressMarker =
	| [typeof TestProgress.FileEnd]
	| [typeof TestProgress.FileResult, unknown]
	| [typeof TestProgress.FileStart, string]
	| [typeof TestProgress.TestEnd, number]
	| [typeof TestProgress.TestStart, string, number];

export function rengineProtocolModulePath(): string {
	return "luau/r-engine-protocol.luau";
}

export function renderRengineProtocol(): string {
	return [
		"--!strict",
		"-- Generated from src/protocol/test-progress.ts by scripts/write-luau-protocol.run.ts. Do not edit.",
		"return {",
		...Object.entries(TestProgress).map(
			([key, value]) => `\t${key} = ${JSON.stringify(value)},`,
		),
		"}",
		"",
	].join("\n");
}

export const testProgressSchema: Type<TestProgressMarker> = type.or(
	type([type.unit(TestProgress.FileStart), "string"]),
	type([type.unit(TestProgress.FileEnd)]),
	type([type.unit(TestProgress.FileResult), "unknown"]),
	type([type.unit(TestProgress.TestStart), "string", "number.integer >= 1"]),
	type([type.unit(TestProgress.TestEnd), "number.integer >= 1"]),
);
