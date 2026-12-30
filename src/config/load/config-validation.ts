import { type, type Type } from "arktype";

import type { Config, GlobalTestConfig, ProjectConfigFile } from "../config-types.ts";
import { objectDefinition } from "../options/option-row.ts";
import { isTestKey } from "../options/options.ts";
import { ROOT_ROWS } from "../options/root-options.ts";
import { GLOBAL_TEST_ROWS, PROJECT_TEST_ROWS } from "../options/test-options.ts";

const projectConfigFileTestSchema = type(
	objectDefinition(
		PROJECT_TEST_ROWS,
		(row) => row.projectRequired === true && row.key !== "include",
	),
).as<ProjectConfigFile>();

export const projectConfigFileSchema: Type<ProjectConfigFile> = type({
	"+": "reject",
	"test": projectConfigFileTestSchema,
})
	.pipe(({ test }) => test)
	.or(projectConfigFileTestSchema)
	.as<ProjectConfigFile>();

export const projectConfigLayerSchema: Type<Partial<ProjectConfigFile>> = type(
	objectDefinition(PROJECT_TEST_ROWS),
).as<Partial<ProjectConfigFile>>();

const globalTestConfigSchema = type(objectDefinition(GLOBAL_TEST_ROWS)).as<GlobalTestConfig>();

export const configSchema: Type<Config> = type({
	...objectDefinition(ROOT_ROWS),
	"test?": globalTestConfigSchema,
}).as<Config>();

const MIGRATED_TYPECHECK_KEYS = new Map([
	["typecheck", "test.typecheck.enabled"],
	["typecheckOnly", "test.typecheck.only"],
	["typecheckTsconfig", "test.typecheck.tsconfig"],
]);

export function assertNoLegacyKeys(raw: unknown): void {
	if (typeof raw !== "object" || raw === null) {
		return;
	}

	const migrated = Object.keys(raw)
		.flatMap((key) => {
			const replacement = MIGRATED_TYPECHECK_KEYS.get(key);
			return replacement === undefined ? [] : [`${key} → ${replacement}`];
		})
		.sort();
	if (migrated.length > 0) {
		throw new Error(
			`\`typecheck\` options have moved under \`test.typecheck\`. Replace these keys: ${migrated.join(", ")}`,
		);
	}

	const misplaced = Object.keys(raw).filter(isTestKey).sort();
	if (misplaced.length > 0) {
		throw new Error(
			`jest options must be wrapped in a \`test:\` block. Move these keys under \`test:\`: ${misplaced.join(", ")}`,
		);
	}
}

export function validateConfig(raw: unknown): Config {
	assertNoLegacyKeys(raw);

	const result = configSchema(raw);
	if (result instanceof type.errors) {
		throw new Error(`Invalid config: ${result.summary}`);
	}

	const { workspace } = result;
	if (
		workspace !== undefined &&
		(workspace.root === undefined) !== (workspace.packages === undefined)
	) {
		throw new Error("workspace.root and workspace.packages must be declared together.");
	}

	return result;
}
