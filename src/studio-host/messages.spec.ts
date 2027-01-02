import { describe, it } from "vitest";

import { clientMessageSchema, hostMessageSchema, STUDIO_HOST_PROTOCOL } from "./messages.ts";

describe("studio host messages", () => {
	it("should raise the protocol number when a message changes", ({ expect }) => {
		expect.assertions(1);

		expect({
			fromHost: hostMessageSchema.expression.split(/ \| (?=\{)/u),
			fromRun: clientMessageSchema.expression.split(/ \| (?=\{)/u),
			protocol: STUDIO_HOST_PROTOCOL,
		}).toStrictEqual({
			fromHost: [
				'{ code: string, expiresAt: number, type: "sign-in-code" }',
				'{ data: string, type: "output" }',
				'{ manualPlugins: string[], type: "prepared", pluginKey?: string }',
				'{ message: string, type: "error" }',
				'{ name: string, text: string, type: "log" }',
				'{ type: "exit" | "expired" | "ready" | "signed-in" | "studio-exit" | "timed-out" }',
				'{ type: "started", step?: string }',
			],
			fromRun: [
				'{ graceCapMs: number % 1 >= 0, type: "release" }',
				String.raw`{ headed: boolean, hidden: boolean, place: /^(?:[\d+\/A-Za-z]{4})*(?:[\d+\/A-Za-z]{2}==|[\d+\/A-Za-z]{3}=)?$/, placeExtension: ".rbxl" | ".rbxlx", runScript: string, runScriptLabel: string, type: "launch" }`,
				'{ token: string, type: "hello", version: string, protocol: number % 1 = 1 }',
				'{ type: "kill" | "prepare" | "sign-in" }',
			],
			protocol: 1,
		});
	});
});
