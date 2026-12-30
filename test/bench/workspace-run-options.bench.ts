/* oxlint-disable vitest/expect-expect, vitest/prefer-expect-assertions -- the host test measures rather than asserts. */
/* eslint-disable flawless/prefer-ending-with-an-expect -- the host test measures rather than asserts. */
import { describe, it } from "vitest";

import type { Config } from "#src/config/config-types.ts";
import { buildWorkspaceRunOptions } from "#src/config/workspace/workspace-run-options.ts";

function agreeingConfigs(count: number): Array<{ config: Config; name: string }> {
	const configs: Array<{ config: Config; name: string }> = [];
	for (let index = 0; index < count; index++) {
		configs.push({
			name: `@scope/pkg-${String(index)}`,
			config: {
				backend: "open-cloud",
				color: true,
				formatters: ["json"],
				parallel: 4,
				port: 3001,
			},
		});
	}

	return configs;
}

const WORKSPACE_ROOT = "/repo";

const PACKAGE_COUNTS = [10, 50, 200];

describe(buildWorkspaceRunOptions, () => {
	it("should benchmark the agreeing-packages consensus path", async ({ bench }) => {
		await bench.compare(
			// eslint-disable-next-line vitest/valid-title -- takes bench handles
			...PACKAGE_COUNTS.map((count) => {
				const perPackageConfigs = agreeingConfigs(count);
				return bench(`${String(count)} packages`, () => {
					buildWorkspaceRunOptions({
						cli: {},
						perPackageConfigs,
						platform: "linux",
						workspaceRoot: WORKSPACE_ROOT,
					});
				});
			}),
		);
	});
});
