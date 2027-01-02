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
	| [typeof TestProgress.FileEnd, number?]
	| [typeof TestProgress.FileResult, unknown]
	| [typeof TestProgress.FileStart, string, number?]
	| [typeof TestProgress.TestEnd, number, number?]
	| [typeof TestProgress.TestStart, string, number, number?];

export function rengineProtocolModulePath(): string {
	return "luau/r-engine-protocol.luau";
}

export function renderRengineProtocol(): string {
	return [
		"--!strict",
		"-- Generated from src/protocol/runner/test-progress.ts by scripts/write-luau-protocol.run.ts. Do not edit.",
		"return {",
		...Object.entries(TestProgress).map(
			([key, value]) => `\t${key} = ${JSON.stringify(value)},`,
		),
		"}",
		"",
	].join("\n");
}

const optionalHostSeconds = type("number").optional();

export const testProgressSchema: Type<TestProgressMarker> = type.or(
	type([type.unit(TestProgress.FileStart), "string", optionalHostSeconds]),
	type([type.unit(TestProgress.FileEnd), optionalHostSeconds]),
	type([type.unit(TestProgress.FileResult), "unknown"]),
	type([type.unit(TestProgress.TestStart), "string", "number.integer >= 1", optionalHostSeconds]),
	type([type.unit(TestProgress.TestEnd), "number.integer >= 1", optionalHostSeconds]),
);
