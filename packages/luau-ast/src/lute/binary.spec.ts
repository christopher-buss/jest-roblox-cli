import { describe, it, vi } from "vitest";

import { checkLuteAsync, findLute, resolveLute, type RunSync } from "./binary.ts";

const INSTALL = "Install lute 1.x (https://github.com/luau-lang/lute) or set";
const VERSION_OPTIONS = { encoding: "utf-8", timeout: 30_000, windowsHide: true };

function printing(stdout: string) {
	return vi.fn<RunSync>(() => stdout);
}

function failing(error: Error) {
	return vi.fn<RunSync>(() => {
		throw error;
	});
}

function resolveWidget(run: RunSync): string {
	return resolveLute({ environment: {}, purpose: "The widget", variable: "WIDGET_LUTE" }, run);
}

describe("binary", () => {
	describe(findLute, () => {
		const environment = { LUTE_PATH: "/shared", WIDGET_LUTE: "/tool" };

		it.for([
			[
				"the configured path",
				{ key: "widgetLute", path: "/configured" },
				environment,
				"/configured",
			],
			["the tool's variable", { key: "widgetLute", path: undefined }, environment, "/tool"],
			[
				"LUTE_PATH after empty values",
				{ key: "widgetLute", path: "" },
				{ ...environment, WIDGET_LUTE: "" },
				"/shared",
			],
			["lute on PATH", { key: "widgetLute", path: undefined }, { LUTE_PATH: "" }, "lute"],
		] as const)("should take %s", ([, configured, variables, expected], { expect }) => {
			expect.assertions(1);

			expect(
				findLute({ configured, environment: variables, variable: "WIDGET_LUTE" }).path,
			).toBe(expected);
		});

		it.for([
			[
				{ configured: { key: "widgetLute", path: "/x" }, variable: "WIDGET_LUTE" },
				"widgetLute",
			],
			[{ variable: "WIDGET_LUTE" }, "WIDGET_LUTE"],
			[{}, "LUTE_PATH"],
		] as const)("should name what the user can set for %o", ([search, setting], { expect }) => {
			expect.assertions(1);

			expect(findLute({ ...search, environment: {} }).setting).toBe(setting);
		});

		it("should read only LUTE_PATH for a tool with no variable", ({ expect }) => {
			expect.assertions(1);

			expect(findLute({ environment }).path).toBe("/shared");
		});
	});

	describe(resolveLute, () => {
		it.for(["1.0.1\n", "v1.2.3-nightly.4\n", "lute 1.4.0-rc.1\n"])(
			"should give the path of a lute that prints %j",
			(printed, { expect }) => {
				expect.assertions(2);

				const run = printing(printed);

				expect(resolveWidget(run)).toBe("lute");
				expect(run).toHaveBeenCalledExactlyOnceWith("lute", ["--version"], VERSION_OPTIONS);
			},
		);

		it.for(["2.1.0", "lute 0.9.1", "1.0", "usage: lute"])(
			"should reject a lute that prints %s",
			(printed, { expect }) => {
				expect.assertions(1);

				expect(() => resolveWidget(printing(`${printed}\n`))).toThrowWithMessage(
					Error,
					`The widget needs lute 1.x, but "lute --version" printed "${printed}". ${INSTALL} WIDGET_LUTE to its path.`,
				);
			},
		);

		it.for([
			[Object.assign(new Error("spawn"), { code: "ENOENT" }), '"lute" was not found'],
			[
				Object.assign(new Error("spawn"), { code: "ETIMEDOUT" }),
				'"lute --version" did not finish in time',
			],
			[
				Object.assign(new Error("denied"), { code: "EACCES" }),
				'"lute --version" failed: denied',
			],
			[new Error("no code"), '"lute --version" failed: no code'],
		] as const)("should report %o and keep it as the cause", ([error, fault], { expect }) => {
			expect.assertions(1);

			expect(() => resolveWidget(failing(error))).toThrow(
				expect.objectContaining({
					cause: error,
					message: `The widget needs lute 1.x, but ${fault}. ${INSTALL} WIDGET_LUTE to its path.`,
				}),
			);
		});
	});

	describe(checkLuteAsync, () => {
		const request = {
			binary: { path: "/tool", setting: "WIDGET_LUTE" },
			purpose: "The widget",
		};

		function replying(error: Error | null, stdout: string) {
			return vi.fn<Parameters<typeof checkLuteAsync>[1]>(async () => ({ error, stdout }));
		}

		it("should accept a supported lute", async ({ expect }) => {
			expect.assertions(2);

			const run = replying(null, "1.0.1\n");

			await expect(checkLuteAsync(request, run)).resolves.toBeUndefined();
			expect(run).toHaveBeenCalledExactlyOnceWith("/tool", ["--version"]);
		});

		it("should reject another version", async ({ expect }) => {
			expect.assertions(1);

			await expect(checkLuteAsync(request, replying(null, "2.0.0\n"))).rejects.toThrow(
				'The widget needs lute 1.x, but "/tool --version" printed "2.0.0".',
			);
		});

		it.for([
			[true, '"/tool --version" did not finish in time.'],
			[false, '"/tool --version" failed: ended.'],
		] as const)("should report a run with killed %s", async ([killed, fault], { expect }) => {
			expect.assertions(1);

			const run = replying(Object.assign(new Error("ended"), { killed }), "");

			await expect(checkLuteAsync(request, run)).rejects.toThrow(fault);
		});
	});
});
