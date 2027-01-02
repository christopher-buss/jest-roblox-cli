import { loadConfigAsync, loadConfigListAsync } from "@isentinel/config-loader";
import { createTemporaryDirectory } from "@isentinel/dev-vitest-utils/integration";

import { describe, it } from "vitest";

import { describeConfigImportContract } from "#test/helpers/contract/config-import.ts";
import { source } from "#test/helpers/widget.ts";

describeConfigImportContract("c12 and Node package resolution", ({ files }, options) => {
	const request = { ...options, cwd: createTemporaryDirectory("config-loader-contract-", files) };
	return {
		cwd: request.cwd,
		loadAsync: async () => loadConfigAsync(source, request),
		loadListAsync: async () => loadConfigListAsync(source, request),
	};
});

describe("c12 export values", () => {
	it("should refuse a value a config cannot hold", async ({ expect }) => {
		expect.assertions(1);

		const cwd = createTemporaryDirectory("config-loader-contract-", {
			"widget.config.ts": 'export default { label: Symbol("label") };',
		});

		await expect(loadConfigAsync(source, { cwd })).rejects.toThrow(
			/widget\.config\.ts exports a value a config cannot hold/u,
		);
	});
});
