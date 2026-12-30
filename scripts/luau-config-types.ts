import { renderLuauConfigTypes } from "@isentinel/config-loader";
import { readTypeDocumentation } from "@isentinel/config-loader/scripts/read-type-documentation";

import path from "node:path";

import { configSchema } from "../src/config/load/config-validation.ts";

const testSchema = configSchema.get("test").exclude("undefined");
const inlineProjectSchema = testSchema
	.get("projects")
	.exclude("undefined")
	.get(0)
	.extract("object");

const NAMED_TYPES = [
	["Backend", configSchema.get("backend").exclude("undefined")],
	[
		"CoverageReporter",
		testSchema.get("coverageReporters").exclude("undefined").get(0).exclude("undefined"),
	],
	[
		"FormatterEntry",
		configSchema.get("formatters").exclude("undefined").get(0).exclude("undefined"),
	],
	["DisplayName", testSchema.get("displayName").extract("object")],
	["SnapshotFormatOptions", testSchema.get("snapshotFormat").exclude("undefined")],
	["CoverageThreshold", testSchema.get("coverageThreshold").exclude("undefined")],
	["TypecheckConfig", testSchema.get("typecheck").exclude("undefined")],
	["ProjectTestConfig", inlineProjectSchema.get("test")],
	["InlineProjectConfig", inlineProjectSchema],
	["GlobalTestConfig", testSchema],
	["WorkspaceConfig", configSchema.get("workspace").exclude("undefined")],
] as const;
const TYPESCRIPT_NAMES = new Map([
	["Backend", "BackendName"],
	["CoverageThreshold", "GlobalTestConfig.coverageThreshold"],
]);

export function renderConfigTypes(): string {
	return renderLuauConfigTypes(configSchema, {
		docClass: {
			name: "JestRobloxConfig",
			description: "The types of a jest-roblox config file.",
		},
		docs: readTypeDocumentation({
			file: path.join(import.meta.dirname, "..", "src", "config", "config-types.ts"),
			types: new Map(
				[...NAMED_TYPES.map(([name]) => name), "Config"].map((name) => {
					return [name, TYPESCRIPT_NAMES.get(name) ?? name];
				}),
			),
		}),
		generator: "scripts/write-luau-config-types.run.ts",
		types: NAMED_TYPES,
	});
}
