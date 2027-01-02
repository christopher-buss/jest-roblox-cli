import process from "node:process";
import { isAgent } from "std-env";

import type { FormatterEntry } from "./formatter-selection.ts";

export function defaultFormatters(isAgentRuntime: boolean = isAgent): Array<FormatterEntry> {
	const defaults: Array<FormatterEntry> = isAgentRuntime ? ["agent"] : ["default"];

	if (process.env["GITHUB_ACTIONS"] === "true") {
		defaults.push("github-actions");
	}

	return defaults;
}
