import path from "node:path";
import { describe, it, vi } from "vitest";

import { isolatedGitEnvironment } from "./git-environment.ts";

const ISOLATION = {
	GIT_CONFIG_GLOBAL: path.join("/root", "no-git-config"),
	GIT_CONFIG_NOSYSTEM: "1",
	XDG_CONFIG_HOME: path.join("/root", "no-xdg-config"),
};

describe(isolatedGitEnvironment, () => {
	it("should replace the git and config variables and keep the others", ({ expect }) => {
		expect.assertions(1);

		expect(
			isolatedGitEnvironment("/root", {
				GIT_CONFIG_GLOBAL: "/home/user/.gitconfig",
				GIT_DIR: "/repo/.git",
				PATH: "/bin",
				XDG_CONFIG_HOME: "/home/user/.config",
			}),
		).toStrictEqual({ ...ISOLATION, PATH: "/bin" });
	});

	it("should remove git variables in any letter case, as Windows reads them", ({ expect }) => {
		expect.assertions(1);

		expect(isolatedGitEnvironment("/root", { Git_Dir: "/repo/.git" })).toStrictEqual(ISOLATION);
	});

	it("should start from the environment of the process", ({ expect, onTestFinished }) => {
		expect.assertions(1);

		onTestFinished(() => {
			vi.unstubAllEnvs();
		});
		vi.stubEnv("KEEP_ME", "1");
		vi.stubEnv("GIT_DIR", "/repo/.git");

		const environment = isolatedGitEnvironment("/root");

		expect([environment["KEEP_ME"], environment["GIT_DIR"]]).toStrictEqual(["1", undefined]);
	});
});
