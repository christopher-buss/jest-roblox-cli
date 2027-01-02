import { describe, it } from "vitest";

import { windowsSystemTool } from "./windows-system-tool.ts";

describe(windowsSystemTool, () => {
	it.for([
		[{ SystemRoot: String.raw`D:\Win` }, String.raw`D:\Win\System32\taskkill.exe`],
		[{ SystemRoot: "" }, String.raw`C:\Windows\System32\taskkill.exe`],
		[{}, String.raw`C:\Windows\System32\taskkill.exe`],
	] as const)("should resolve taskkill under %j", ([environment, expected], { expect }) => {
		expect.assertions(1);

		expect(windowsSystemTool(environment, "taskkill.exe")).toBe(expected);
	});
});
