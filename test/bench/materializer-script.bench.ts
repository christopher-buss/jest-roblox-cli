/* oxlint-disable vitest/expect-expect, vitest/prefer-expect-assertions -- the host test measures rather than asserts. */
/* eslint-disable flawless/prefer-ending-with-an-expect -- the host test measures rather than asserts. */
import { describe, it } from "vitest";

import { DEFAULT_CONFIG } from "#src/config/resolved/resolved-config.ts";
import { buildJestArgv, indexArgv } from "#src/runner-payload/jest-argv.ts";
import {
	generateMaterializerScript,
	type MaterializerInput,
} from "#src/runner-payload/materializer-script.ts";

function materializerInputs(packageCount: number): Array<MaterializerInput> {
	return Array.from({ length: packageCount }, (_unused, index) => {
		const packageName = `@scope/pkg-${String(index)}`;
		return {
			config: indexArgv(
				buildJestArgv({
					config: { ...DEFAULT_CONFIG, rootDir: `/repo/packages/pkg-${String(index)}` },
				}),
				index,
			),
			pkg: packageName,
			project: packageName,
		};
	});
}

const PACKAGE_COUNTS = [10, 50, 200];

describe(generateMaterializerScript, () => {
	it("should benchmark the materializer payload build", async ({ bench }) => {
		await bench.compare(
			// eslint-disable-next-line vitest/valid-title -- takes bench handles
			...PACKAGE_COUNTS.map((count) => {
				const inputs = materializerInputs(count);
				return bench(`${String(count)} packages`, () => {
					generateMaterializerScript(inputs);
				});
			}),
		);
	});
});
