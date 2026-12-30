import type { Config, GlobalTestConfig, ProjectTestConfig } from "../config-types.ts";
import { CLI_ONLY_ROWS } from "./cli-only-options.ts";
import type { CliOnlyKey, OptionRow } from "./option-row.ts";
import { ROOT_ROWS } from "./root-options.ts";
import { GLOBAL_TEST_ROWS, PROJECT_TEST_ROWS } from "./test-options.ts";

export type ConfigKey =
	| Exclude<keyof Config, "test">
	| keyof GlobalTestConfig
	| keyof ProjectTestConfig;

export type OptionKey = ConfigKey | Exclude<CliOnlyKey, "files" | "related">;

export const CONFIG_ROWS: ReadonlyArray<OptionRow<ConfigKey>> = [
	...ROOT_ROWS,
	...GLOBAL_TEST_ROWS,
	...PROJECT_TEST_ROWS.filter(({ location }) => location === "project"),
];

export type ConfigFields = Partial<Record<ConfigKey, unknown>>;

export const OPTION_ROWS: ReadonlyArray<OptionRow<OptionKey>> = [...CONFIG_ROWS, ...CLI_ONLY_ROWS];

export const JEST_ARGV_KEYS: ReadonlySet<string> = new Set(
	CONFIG_ROWS.filter((row) => row.jest === true).map(({ key }) => key),
);

export const BASE_JOINING_KEYS: ReadonlyArray<string> = GLOBAL_TEST_ROWS.filter(
	(row) => row.joinsBase === true,
).map(({ key }) => key);

export const STUB_KEYS: ReadonlySet<string> = new Set(
	PROJECT_TEST_ROWS.filter((row) => row.jest === true && row.key !== "outDir").map(
		({ key }) => key,
	),
);

export function isTestKey(key: string): boolean {
	return GLOBAL_TEST_ROWS.some((row) => row.key === key);
}
