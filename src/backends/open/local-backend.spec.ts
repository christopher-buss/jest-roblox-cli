import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import { describe, it } from "vitest";

import type { WorkersConfig } from "../../config/options/workers-option.ts";
import type { ChildProcessRunner } from "../../process/child-process.ts";
import { RengineBackend } from "../r-engine/r-engine.ts";
import { importLocalBackendAsync } from "./local-backend.ts";

describe(importLocalBackendAsync, () => {
	const workers = { isolate: false, max: "auto" } satisfies Required<WorkersConfig>;
	const dependencies = {
		countPhysicalCores: () => 2,
		fileSystem: createMemoryFileSystem().fileSystem,
	};

	it("should build the r-engine backend", async ({ expect }) => {
		expect.assertions(1);

		const backend = await importLocalBackendAsync(
			{ kind: "r-engine", rEnginePath: "r-engine", workers },
			{ ...dependencies, childProcess: fromAny<ChildProcessRunner, unknown>({}) },
		);

		expect(backend).toBeInstanceOf(RengineBackend);
	});
});
