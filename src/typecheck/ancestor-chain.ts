import type { RawTestDefinition, TestDefinition, TestMode } from "./typecheck-types.ts";

export function readMode(modifier: string | undefined, fallback: TestMode): TestMode {
	return modifier === "skip" || modifier === "todo" ? { mode: modifier } : fallback;
}

export function buildAncestorChain(sorted: Array<RawTestDefinition>): Array<TestDefinition> {
	const result: Array<TestDefinition> = [];
	const suiteStack: Array<TestDefinition> = [];

	for (const definition of sorted) {
		while (
			suiteStack.length > 0 &&
			// Stryker disable next-line EqualityOperator: calls never abut.
			suiteStack.at(-1)!.end <= definition.start // oxlint-disable-line typescript/no-non-null-assertion -- stack length > 0
		) {
			suiteStack.pop();
		}

		const inheritedMode = suiteStack.at(-1)?.mode;
		const resolved = {
			...(inheritedMode === undefined ? {} : { mode: inheritedMode }),
			...definition,
			ancestorNames: suiteStack.map((suite) => suite.name),
		} satisfies TestDefinition;
		result.push(resolved);

		if (definition.type === "suite") {
			suiteStack.push(resolved);
		}
	}

	return result;
}
