import type { MemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import { describe, it } from "vitest";

import { stampPluginVersion } from "./stamp-plugin-version.ts";

function seed(version: string): MemoryFileSystem {
	return createMemoryFileSystem({
		"/pkg/package.json": JSON.stringify({ name: "@isentinel/jest-roblox", version }),
		"/pkg/plugin/src/init.server.luau": "",
	});
}

describe(stampPluginVersion, () => {
	it("should write the package version as a Luau module", ({ expect }) => {
		expect.assertions(2);

		const { fileSystem, volume } = seed("1.2.3");

		expect(stampPluginVersion("/pkg", fileSystem)).toBe("1.2.3");
		expect(volume.readFileSync("/pkg/plugin/src/version.luau", "utf8")).toContain(
			'return "1.2.3"',
		);
	});

	it("should overwrite a stamp left by an earlier build", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = seed("2.0.0");
		volume.writeFileSync("/pkg/plugin/src/version.luau", 'return "0.0.1"');

		stampPluginVersion("/pkg", fileSystem);

		expect(volume.readFileSync("/pkg/plugin/src/version.luau", "utf8")).not.toContain("0.0.1");
	});
});
