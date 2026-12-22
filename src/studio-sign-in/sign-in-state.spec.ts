import { describe, it } from "vitest";

import { readSignInState } from "./sign-in-state.ts";

const PRIVATE_KEY = "private-key-never-printed";

function codeLine(code: string, expirationTime: string): string {
	return `2026-12-12T10:00:00.100Z,1.0,abcd,6 [FLog::QuickSignInUtil] QR Create returned error, but parsing as success: status=200 body={"code":"${code}","status":"Created","privateKey":"${PRIVATE_KEY}","expirationTime":"${expirationTime}"}`;
}

const CODE_LINE = codeLine("42V7DB", "2026-12-12T10:05:00.000Z");

describe(readSignInState, () => {
	it("should read the code and its expiry and leave the private key out", ({ expect }) => {
		expect.assertions(2);

		const state = readSignInState(
			`${CODE_LINE}\nStarting awaitQuickSignIn via polling: code=42V7DB`,
		);

		expect(state).toStrictEqual({
			code: "42V7DB",
			expiresAt: Date.UTC(2026, 11, 12, 10, 5),
			kind: "code",
		});
		expect(JSON.stringify(state)).not.toContain(PRIVATE_KEY);
	});

	it("should read the last code when Studio appends a replacement", ({ expect }) => {
		expect.assertions(1);

		const text = [
			CODE_LINE,
			codeLine("MID001", "2026-12-12T10:10:00.000Z"),
			codeLine("NEXT01", "2026-12-12T10:20:00.000Z"),
		].join("\n");

		expect(readSignInState(text)).toStrictEqual({
			code: "NEXT01",
			expiresAt: Date.UTC(2026, 11, 12, 10, 20),
			kind: "code",
		});
	});

	it("should count a signed-in log as signed in, after a code too", ({ expect }) => {
		expect.assertions(1);

		const text = `${CODE_LINE}\nCompleteQuickSignIn succeeded\n[FLog::StudioTimingLog] Authenticated : YES`;

		expect(readSignInState(text)).toStrictEqual({ kind: "signed-in" });
	});

	it.for([
		["an empty log", ""],
		["an early Authenticated : NO", "[FLog::StudioTimingLog] Authenticated : NO"],
		["a code with a bad expiry", CODE_LINE.replace("2026-12-12T10:05:00.000Z", "soon")],
	] as const)("should count %s as pending", ([, text], { expect }) => {
		expect.assertions(1);

		expect(readSignInState(text)).toStrictEqual({ kind: "pending" });
	});
});
