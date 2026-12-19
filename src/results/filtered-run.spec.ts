import { describe, it } from "vitest";

import { isFilteredRun, type TestFilters } from "./filtered-run.ts";

describe(isFilteredRun, () => {
	it.for<{ filters: TestFilters; label: string }>([
		{ filters: { files: ["src/a.spec.ts"] }, label: "positional files" },
		{ filters: { project: ["client"] }, label: "--project" },
		{ filters: { testPathPattern: "math" }, label: "testPathPattern" },
		{ filters: { testNamePattern: "adds" }, label: "testNamePattern" },
	])("should flag a run filtered by $label", ({ filters }, { expect }) => {
		expect.assertions(1);

		expect(isFilteredRun(filters)).toBeTrue();
	});

	it.for<{ filters: TestFilters; label: string }>([
		{ filters: {}, label: "no filter" },
		{ filters: { files: [], project: [] }, label: "empty file and project lists" },
	])("should not flag a run with $label", ({ filters }, { expect }) => {
		expect.assertions(1);

		expect(isFilteredRun(filters)).toBeFalse();
	});
});
