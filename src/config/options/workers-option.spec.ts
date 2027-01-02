import { type } from "arktype";
import { describe, it } from "vitest";

import {
	parseWorkersMax,
	resolveWorkerLimit,
	resolveWorkers,
	workersConfigSchema,
} from "./workers-option.ts";

describe("workers-option", () => {
	describe(parseWorkersMax, () => {
		it("should read a count, a percentage, or auto", ({ expect }) => {
			expect.assertions(3);

			expect(parseWorkersMax("4")).toBe(4);
			expect(parseWorkersMax("50%")).toBe("50%");
			expect(parseWorkersMax("auto")).toBe("auto");
		});

		it.for(["0", "-1", "1.5", "0%", "many"])("should refuse %s", (raw, { expect }) => {
			expect.assertions(1);

			expect(() => parseWorkersMax(raw)).toThrow(
				`Invalid --workers value "${raw}". Must be a positive integer, a percentage such as "50%", or "auto".`,
			);
		});
	});

	describe(resolveWorkers, () => {
		it("should take each field from the CLI, else the config, else its default", ({
			expect,
		}) => {
			expect.assertions(3);

			expect(resolveWorkers({}, undefined)).toStrictEqual({ isolate: false, max: "auto" });
			expect(resolveWorkers({}, { isolate: true, max: 3 })).toStrictEqual({
				isolate: true,
				max: 3,
			});
			expect(
				resolveWorkers({ fileWorkers: "50%", isolate: false }, { isolate: true, max: 3 }),
			).toStrictEqual({ isolate: false, max: "50%" });
		});
	});

	describe(resolveWorkerLimit, () => {
		it("should use one worker when the CPU share rounds down to zero", ({ expect }) => {
			expect.assertions(1);

			expect(resolveWorkerLimit({ auto: () => 3, cpus: () => 2, max: "25%" })).toBe(1);
		});

		it("should use the backend's auto count, a fixed count, or a share of the CPUs", ({
			expect,
		}) => {
			expect.assertions(3);

			const context = { auto: () => 3, cpus: () => 10 };

			expect(resolveWorkerLimit({ ...context, max: "auto" })).toBe(3);
			expect(resolveWorkerLimit({ ...context, max: 6 })).toBe(6);
			expect(resolveWorkerLimit({ ...context, max: "25%" })).toBe(2);
		});
	});

	describe(workersConfigSchema, () => {
		it("should take max and isolate, and refuse other keys and counts", ({ expect }) => {
			expect.assertions(4);

			expect(workersConfigSchema({ isolate: true, max: "25%" })).toStrictEqual({
				isolate: true,
				max: "25%",
			});
			expect(workersConfigSchema({ max: 3 })).toStrictEqual({ max: 3 });
			expect(workersConfigSchema({ max: 0 })).toBeInstanceOf(type.errors);
			expect(workersConfigSchema({ count: 2 })).toBeInstanceOf(type.errors);
		});
	});
});
