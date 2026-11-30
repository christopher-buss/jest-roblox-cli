import type { ExecErrorTestFileResult, TestFileResult } from "./jest-result-types.ts";

export const EXEC_ERROR_FILE_PATH = "<exec-error>";

export function execErrorReason(file: TestFileResult): "failed to run" | "timed out" {
	return file.timedOut === true ? "timed out" : "failed to run";
}

export function execErrorTitle(file: TestFileResult): string {
	return `Test suite ${execErrorReason(file)}`;
}

export function hasExecError(file: TestFileResult): file is ExecErrorTestFileResult {
	return (
		file.failureMessage !== undefined &&
		file.failureMessage !== "" &&
		file.testResults.length === 0
	);
}
