import type { JestResult, TestCaseResult, TestFileResult } from "../../types/jest-result-types.ts";
import type { RawErrorsMap, TestDefinition, TypeTestDiagnostic } from "../typecheck-types.ts";

export interface FileInfo {
	definitions: Array<TestDefinition>;
	locations: Map<string, number>;
}

interface PartitionedErrors {
	errorsByTest: Map<TestDefinition, Array<string>>;
	fileErrors: Array<string>;
}

export function mapErrorsToTests({
	errors,
	files,
	ignoreSourceErrors = false,
	startTime,
}: {
	errors: RawErrorsMap;
	files: Map<string, FileInfo>;
	ignoreSourceErrors?: boolean | undefined;
	startTime: number;
}): JestResult {
	const testResults: Array<TestFileResult> = [];
	let numberFailed = 0;
	let numberPassed = 0;

	for (const [filePath, fileInfo] of files) {
		const fileErrors = errors.get(filePath) ?? [];
		const fileResult = buildFileResult({ errors: fileErrors, fileInfo, filePath });
		testResults.push(fileResult);
		numberFailed += fileResult.numFailingTests;
		numberPassed += fileResult.numPassingTests;
	}

	const sourceResults = collectSourceResults({ errors, files, ignoreSourceErrors });
	for (const sourceResult of sourceResults) {
		testResults.push(sourceResult);
		numberFailed += sourceResult.numFailingTests;
	}

	return {
		numFailedTests: numberFailed,
		numPassedTests: numberPassed,
		numPendingTests: 0,
		numTotalTests: numberFailed + numberPassed,
		startTime,
		success: numberFailed === 0,
		testResults,
	};
}

export function createLocationsIndexMap(source: string): Map<string, number> {
	const map = new Map<string, number>();
	let index = 0;
	let line = 1;
	let column = 1;

	for (const char of source) {
		map.set(`${String(line)}:${String(column)}`, index);
		index++;

		if (char === "\n") {
			line++;
			column = 1;
		} else {
			column++;
		}
	}

	return map;
}

function buildSourceResult(filePath: string, errors: Array<TypeTestDiagnostic>): TestFileResult {
	const failureMessages = errors.map((error) => `${error.code}: ${error.message}`);

	return {
		numFailingTests: 1,
		numPassingTests: 0,
		numPendingTests: 0,
		testFilePath: filePath,
		testResults: [
			{
				ancestorTitles: [],
				failureMessages,
				fullName: "<source type error>",
				status: "failed",
				title: "<source type error>",
			},
		],
	};
}

function collectSourceResults({
	errors,
	files,
	ignoreSourceErrors,
}: {
	errors: RawErrorsMap;
	files: Map<string, FileInfo>;
	ignoreSourceErrors: boolean;
}): Array<TestFileResult> {
	const sourceResults: Array<TestFileResult> = [];
	for (const [filePath, fileErrors] of errors) {
		if (files.has(filePath)) {
			continue;
		}

		if (ignoreSourceErrors && fileErrors.every((error) => error.stopsCheck !== true)) {
			continue;
		}

		sourceResults.push(buildSourceResult(filePath, fileErrors));
	}

	return sourceResults;
}

function partitionErrors({
	errors,
	indexMap,
	sortedDefinitions,
}: {
	errors: Array<TypeTestDiagnostic>;
	indexMap: Map<string, number>;
	sortedDefinitions: Array<TestDefinition>;
}): PartitionedErrors {
	const errorsByTest = new Map<TestDefinition, Array<string>>();
	const fileErrors: Array<string> = [];

	for (const error of errors) {
		const charIndex = indexMap.get(`${String(error.line)}:${String(error.column)}`);
		const definition =
			charIndex !== undefined
				? sortedDefinitions.find((td) => td.start <= charIndex && td.end >= charIndex)
				: undefined;

		const message = `${error.code}: ${error.message}`;

		if (definition) {
			const existing = errorsByTest.getOrInsert(definition, []);
			existing.push(message);
		} else {
			fileErrors.push(message);
		}
	}

	return { errorsByTest, fileErrors };
}

function buildTestCases(
	testDefinitions: Array<TestDefinition>,
	{ errorsByTest, fileErrors }: PartitionedErrors,
): Array<TestCaseResult> {
	const testCases: Array<TestCaseResult> = testDefinitions.map((definition) => {
		const failures = errorsByTest.get(definition) ?? [];
		return {
			ancestorTitles: definition.ancestorNames,
			failureMessages: failures,
			fullName: [...definition.ancestorNames, definition.name].join(" > "),
			status: failures.length > 0 ? "failed" : "passed",
			title: definition.name,
		};
	});

	if (fileErrors.length > 0) {
		testCases.unshift({
			ancestorTitles: [],
			failureMessages: fileErrors,
			fullName: "<file-level type error>",
			status: "failed",
			title: "<file-level type error>",
		});
	}

	return testCases;
}

function buildFileResult({
	errors,
	fileInfo,
	filePath,
}: {
	errors: Array<TypeTestDiagnostic>;
	fileInfo: FileInfo;
	filePath: string;
}): TestFileResult {
	const testDefinitions = fileInfo.definitions.filter((definition) => definition.type === "test");
	const sortedDefinitions = testDefinitions.toSorted((a, b) => b.start - a.start);

	const partitioned = partitionErrors({
		errors,
		indexMap: fileInfo.locations,
		sortedDefinitions,
	});
	const testCases = buildTestCases(testDefinitions, partitioned);
	const numberFailing = testCases.filter((testCase) => testCase.status === "failed").length;

	return {
		numFailingTests: numberFailing,
		numPassingTests: testCases.length - numberFailing,
		numPendingTests: 0,
		testFilePath: filePath,
		testResults: testCases,
	};
}
