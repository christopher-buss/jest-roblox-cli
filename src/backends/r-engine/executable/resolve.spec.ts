import { fromAny } from "@total-typescript/shoehorn";

import { describe, it, vi } from "vitest";

import type { ChildProcessRunner } from "../../../process/child-process.ts";
import { resolveRengine } from "./resolve.ts";

function printing(version: string) {
	const execFileSync = vi.fn<(...args: Array<unknown>) => string>().mockReturnValue(version);
	return { childProcess: fromAny<ChildProcessRunner, unknown>({ execFileSync }), execFileSync };
}

describe(resolveRengine, () => {
	it.for([
		{ configured: undefined, expected: "r-engine" },
		{ configured: "/tools/r-engine", expected: "/tools/r-engine" },
	])(
		"should run $expected when the config names $configured",
		({ configured, expected }, { expect }) => {
			expect.assertions(2);

			const { childProcess, execFileSync } = printing("r-engine 0.33.0\n");

			expect(resolveRengine(childProcess, { configuredPath: configured })).toBe(expected);
			expect(execFileSync).toHaveBeenCalledExactlyOnceWith(
				expected,
				["--version"],
				expect.anything(),
			);
		},
	);

	it("should refuse a version that is too old", ({ expect }) => {
		expect.assertions(1);

		const { childProcess } = printing("r-engine 0.1.0\n");

		expect(() => resolveRengine(childProcess)).toThrow(
			/The r-engine backend needs r-engine .* or newer/u,
		);
	});

	it("should refuse a version below the minimum of the caller", ({ expect }) => {
		expect.assertions(1);

		const { childProcess } = printing("r-engine 0.40.0\n");

		expect(() => resolveRengine(childProcess, { minimumVersion: "0.41.0" })).toThrow(
			"needs r-engine 0.41.0 or newer",
		);
	});
});
