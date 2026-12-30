import { createDefineConfig } from "c12";

import type { Config, GlobalTestConfig, InlineProjectConfig } from "./config-types.ts";
import type { MergerKey } from "./options/option-row.ts";

/** Config file input; homomorphic so each key keeps its JSDoc on hover. */
export type ConfigInput = {
	[K in keyof Config]?: K extends "test"
		? GlobalTestConfigInput
		: K extends MergerKey
			? Mergeable<NonNullable<Config[K]>>
			: Config[K];
};

/**
 * Takes the default value of a key and returns the value to use.
 * @template T - Value type of the key.
 */
type MergerFunction<T> = (defaults: T) => T;

/**
 * A value, or a function that derives it from the default.
 * @template T - Value type of the key.
 */
type Mergeable<T> = MergerFunction<T> | T;

/**
 * The `test` options a config may set, with merger functions on mergeable
 * keys.
 */
type GlobalTestConfigInput = {
	[K in keyof GlobalTestConfig]?: K extends MergerKey
		? Mergeable<NonNullable<GlobalTestConfig[K]>>
		: GlobalTestConfig[K];
};

/** Identity helper that types a `jest.config.*` file. */
export const defineConfig: (input: ConfigInput) => ConfigInput = createDefineConfig<ConfigInput>();

/** Identity helper that types one `test.projects` entry. */
export const defineProject: (input: InlineProjectConfig) => InlineProjectConfig =
	createDefineConfig<InlineProjectConfig>();
