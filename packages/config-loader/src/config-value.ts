import { type ArkErrors, scope } from "arktype";

/** A function value: it receives the merged value of the layers below it. */
export type ConfigFunction = (below: ConfigValue) => ConfigValue;

/** A value a config file may hold. */
export type ConfigValue =
	| Array<ConfigValue>
	| boolean
	| ConfigFunction
	| ConfigRecord
	| null
	| number
	| string
	| undefined;

/** A config layer, or a record inside one: settings keyed by name. */
export interface ConfigRecord {
	[key: string]: ConfigValue;
}

const configValueSchema = scope({
	record: { "[string]": "value" },
	value: "boolean | null | number | string | undefined | Function | value[] | record",
})
	.type("value")
	.as<ConfigValue>();

export function isConfigRecord(value: ConfigValue): value is ConfigRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseConfigValue(value: unknown): ArkErrors | ConfigValue {
	return configValueSchema(value);
}
