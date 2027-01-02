export interface TestFilters {
	files?: ReadonlyArray<string> | undefined;
	project?: ReadonlyArray<string> | undefined;
	testNamePattern?: string | undefined;
	testPathPattern?: string | undefined;
}

export function isFilteredRun({
	files,
	project,
	testNamePattern,
	testPathPattern,
}: TestFilters): boolean {
	return (
		[files, project].some((list) => list !== undefined && list.length > 0) ||
		testNamePattern !== undefined ||
		testPathPattern !== undefined
	);
}
