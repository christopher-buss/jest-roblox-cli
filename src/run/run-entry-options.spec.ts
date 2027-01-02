import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import { describe, it, vi } from "vitest";

import { createRunSeams } from "#test/helpers/unit/run-seams.ts";
import { readTimingSetting, settleRunEntry } from "./run-entry-options.ts";
import type { RunSeams } from "./seams.ts";

describe("run-entry-options", () => {
	describe(readTimingSetting, () => {
		it("should enable timing only when TIMING is set", ({ expect }) => {
			expect.assertions(2);

			vi.stubEnv("TIMING", undefined);

			expect(readTimingSetting()).toBeFalse();

			vi.stubEnv("TIMING", "");

			expect(readTimingSetting()).toBeTrue();
		});
	});

	describe(settleRunEntry, () => {
		it("should keep the caller's file system", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();

			expect(settleRunEntry({ fileSystem }).fileSystem).toBe(fileSystem);
		});

		it("should map coverage through the caller's file system unless the call names one", ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const other = createMemoryFileSystem().fileSystem;
			const mapCoverage = vi.fn<RunSeams["mapCoverage"]>(() => ({ files: {} }));
			const { seams } = settleRunEntry({
				fileSystem,
				seams: createRunSeams({ mapCoverage }),
			});
			const input: Parameters<RunSeams["mapCoverage"]>[0] = fromAny({
				coverageData: {},
				manifest: {},
			});

			seams.mapCoverage(input);
			seams.mapCoverage({ ...input, fileSystem: other });

			expect(mapCoverage.mock.calls.map(([options]) => options.fileSystem)).toStrictEqual([
				fileSystem,
				other,
			]);
		});
	});
});
