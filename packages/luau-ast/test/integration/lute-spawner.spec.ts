import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { writeTemporaryLuauScript } from "@isentinel/luau-ast";

import path from "node:path";
import { describe, it } from "vitest";

describe(writeTemporaryLuauScript, () => {
	it("should create a temporary script containing the supplied source", ({ expect }) => {
		expect.assertions(3);

		const { fileSystem } = createMemoryFileSystem();
		const scriptPath = writeTemporaryLuauScript(
			{
				name: "luau-ast-standards-test",
				source: "print('hello')",
			},
			fileSystem,
		);

		expect(path.isAbsolute(scriptPath)).toBeTrue();
		expect(scriptPath).toMatch(/luau-ast-standards-test\.\d+\.luau$/);
		expect(fileSystem.readFileSync(scriptPath, "utf8")).toBe("print('hello')");
	});
});
