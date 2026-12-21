import { nodeRunSeams, type RunSeams } from "#src/run/seams.ts";
import {
	createFakeRengine,
	type FakeJob,
	type FakeRengine,
} from "#test/helpers/integration/fake-r-engine.ts";

interface PassedTest {
	ancestorTitles: Array<string>;
	failureMessages: Array<string>;
	fullName: string;
	status: "passed";
	title: string;
}

interface PassingResult {
	numFailedTests: number;
	numPassedTests: number;
	numPendingTests: number;
	numTotalTests: number;
	startTime: number;
	success: true;
	testResults: [
		{
			numFailingTests: number;
			numPassingTests: number;
			numPendingTests: number;
			testFilePath: string;
			testResults: Array<PassedTest>;
		},
	];
}

export function passingResult(testFilePath: string, titles: ReadonlyArray<string>): PassingResult {
	return {
		numFailedTests: 0,
		numPassedTests: titles.length,
		numPendingTests: 0,
		numTotalTests: titles.length,
		startTime: 0,
		success: true,
		testResults: [
			{
				numFailingTests: 0,
				numPassingTests: titles.length,
				numPendingTests: 0,
				testFilePath,
				testResults: titles.map((title): PassedTest => {
					return {
						ancestorTitles: [],
						failureMessages: [],
						fullName: title,
						status: "passed",
						title,
					};
				}),
			},
		],
	};
}

export function fakeRengineSeams({
	fileSystem,
	jobs,
	version = "r-engine 0.30.0",
}: {
	fileSystem: { writeFileSync: (path: string, contents: string) => void };
	jobs: ReadonlyArray<FakeJob>;
	version?: string;
}): { fake: FakeRengine; seams: RunSeams } {
	const fake = createFakeRengine({
		jobs,
		version,
		writeFile: (path, contents) => {
			fileSystem.writeFileSync(path, contents);
		},
	});
	const seams = nodeRunSeams();
	return {
		fake,
		seams: {
			...seams,
			childProcess: fake.childProcess,
			openBackend: (options) => {
				return seams.openBackend({ ...options, countPhysicalCores: () => 2 });
			},
			tsconfigReader: () => null,
		},
	};
}
