import * as matchers from "jest-extended";
import { expect, type ExpectStatic, vi } from "vitest";

/** Adds the jest-extended matchers that Vitest's `expect` does not have. */
export function registerJestExtended(): void {
	const builtIn = expect(undefined);
	const added = { ...matchers };
	for (const name of Object.keys(added)) {
		if (name in builtIn) {
			delete added[name];
		}
	}

	expect.extend(added);
}

/**
 * Runs the common matchers, so their first-call cost in a worker lands in setup
 * and not in the first test of a file. Leaves the expect state as found.
 *
 * @param target - The `expect` to warm.
 */
export function warmExpect(target: ExpectStatic): void {
	const state = { ...target.getState() };
	const sample = { list: [1, { name: "a" }] };
	target(sample).toBe(sample);
	target(sample).toEqual({ list: [1, { name: "a" }] });
	target(sample).toStrictEqual({ list: [1, { name: "a" }] });
	target(sample).toMatchObject({ list: [1, { name: "a" }] });
	target(() => {
		throw new Error("warm");
	}).toThrow("warm");
	const spy = vi.fn();
	spy(1);
	target(spy).toHaveBeenCalledWith(1);
	target.setState(state);
}

registerJestExtended();

warmExpect(expect);
