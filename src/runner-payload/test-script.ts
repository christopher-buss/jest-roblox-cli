import { embedConfigJson } from "../protocol/payload/long-string.ts";
import template from "../test-runner.bundled.luau";
import type { IndexedJestArgv } from "./jest-argv.ts";

export function generateTestScript(configs: ReadonlyArray<IndexedJestArgv>): string {
	return embedConfigJson(template, JSON.stringify({ configs }));
}
