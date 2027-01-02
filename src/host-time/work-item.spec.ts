import { fromPartial } from "@total-typescript/shoehorn";

import { describe, it } from "vitest";

import type { TestFileResult } from "../types/jest-result-types.ts";
import { measureWorkItem, sumFileHostMs } from "./work-item.ts";

describe("work-item", () => {
	describe(sumFileHostMs, () => {
		it("should distinguish missing measurements from zero time", ({ expect }) => {
			expect.assertions(1);

			expect([
				sumFileHostMs([fromPartial<TestFileResult>({})]),
				sumFileHostMs([fromPartial<TestFileResult>({ hostMs: 0 })]),
			]).toStrictEqual([undefined, 0]);
		});
	});

	describe(measureWorkItem, () => {
		it("should keep the measured host time and Jest phase totals", ({ expect }) => {
			expect.assertions(1);

			const files = [
				fromPartial<TestFileResult>({ hostMs: 2 }),
				fromPartial<TestFileResult>({ hostMs: 3 }),
			];

			expect(measureWorkItem(files, { setupMs: 1, testsMs: 8 })).toStrictEqual({
				filesMs: 5,
				setupMs: 1,
				testsMs: 8,
			});
		});
	});
});
