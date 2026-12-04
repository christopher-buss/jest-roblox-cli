import { defaultFormatters } from "./default-formatters.ts";
import type { ConfigFields, ConfigKey } from "./options.ts";
import { CONFIG_ROWS } from "./options.ts";
import type { CliOptions, ResolvedConfig } from "./resolved-config.ts";

const FLAGGED_CONFIG_KEYS: ReadonlyArray<ConfigKey> = CONFIG_ROWS.filter(
	(row) => row.cli !== undefined,
).map(({ key }) => key);

export function mergeCliWithConfig(cli: CliOptions, config: ResolvedConfig): ResolvedConfig {
	const merged: ResolvedConfig = {
		...config,
		experimentalVmParallel: cli.experimentalVmParallel,
	};
	const cliFields: ConfigFields = cli;
	const configFields: ConfigFields = config;
	const mergedFields: ConfigFields = merged;
	for (const key of FLAGGED_CONFIG_KEYS) {
		mergedFields[key] = cliFields[key] ?? configFields[key];
	}

	merged.formatters ??= defaultFormatters();
	return merged;
}
