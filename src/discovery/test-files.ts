import type { ResolvedTypecheckConfig } from "../config/resolved/resolve-typecheck-config.ts";
import { isTypeTestFile } from "../test-files/test-file-kind.ts";

export interface ClassifiedTestFiles {
	runtimeFiles: Array<string>;
	typeTestFiles: Array<string>;
}

export function filterByTestPathPattern(
	files: Array<string>,
	testPathPattern: string | undefined,
): Array<string> {
	if (testPathPattern === undefined) {
		return files;
	}

	const pathPattern = new RegExp(testPathPattern, "i");
	return files.filter((file) => pathPattern.test(file));
}

export function classifyTestFiles(
	files: Array<string>,
	typecheck: ResolvedTypecheckConfig,
): ClassifiedTestFiles {
	const typeTestFiles = typecheck.enabled ? files.filter(isTypeTestFile) : [];
	const runtimeFiles = typecheck.only ? [] : files.filter((file) => !isTypeTestFile(file));
	return { runtimeFiles, typeTestFiles };
}
