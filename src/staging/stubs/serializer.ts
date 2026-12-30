import { isString } from "remeda";

import type { ProjectTestConfig } from "../../config/config-types.ts";
import type { UndefinedTolerant } from "../../config/resolved/resolved-config.ts";
import { DEFAULT_CONFIG } from "../../config/resolved/resolved-config.ts";
import {
	toRobloxTestMatch,
	toRobloxTestPathIgnorePatterns,
} from "../../test-files/test-file-kind.ts";
import { HEADER } from "./files.ts";

const SKIP_FIELDS: ReadonlySet<string> = new Set(["exclude", "include"]);

export type StubConfig = Partial<UndefinedTolerant<ProjectTestConfig>>;

export function serializeToLuau(config: StubConfig): string {
	let output = `${HEADER}return {\n`;

	const robloxConfig = {
		...config,
		testPathIgnorePatterns: toRobloxTestPathIgnorePatterns(
			config.testPathIgnorePatterns ?? DEFAULT_CONFIG.testPathIgnorePatterns,
		),
	};
	for (const [key, value] of Object.entries(robloxConfig)) {
		if (value === undefined || SKIP_FIELDS.has(key)) {
			continue;
		}

		const serialized = serializeLuauValue(
			key === "testMatch" && Array.isArray(value)
				? toRobloxTestMatch(value.filter(isString))
				: value,
		);

		output += `\t${key} = ${serialized},\n`;
	}

	output += "}\n";
	return output;
}

function escapeString(value: string): string {
	return value
		.replace(/\\/g, "\\\\")
		.replace(/"/g, '\\"')
		.replace(/\n/g, "\\n")
		.replace(/\r/g, "\\r")
		.replace(/\t/g, "\\t");
}

function serializeLuauValue(value: unknown): string {
	if (typeof value === "string") {
		return `"${escapeString(value)}"`;
	}

	if (Array.isArray(value)) {
		const items = value.map((item) => serializeLuauValue(item));
		return `{ ${items.join(", ")} }`;
	}

	if (typeof value === "object" && value !== null) {
		const entries = Object.entries(value)
			.filter(([, propertyValue]) => propertyValue !== undefined)
			.map(([key, propertyValue]) => `${key} = ${serializeLuauValue(propertyValue)}`);
		return `{ ${entries.join(", ")} }`;
	}

	return String(value);
}
