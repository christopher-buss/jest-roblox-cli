import path from "node:path";
import process from "node:process";

const GIT_VARIABLE = /^GIT_/iu;

/**
 * Returns `environment` for git in a test repository: no `GIT_*` variable of a
 * hook that runs the test, and no git config, hooks or ignore file of the user
 * or the machine.
 *
 * @param root - The temporary directory of the test.
 * @param environment - The variables to start from.
 * @returns A new environment.
 */
export function isolatedGitEnvironment(
	root: string,
	environment: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
	return {
		...Object.fromEntries(
			Object.entries(environment).filter(([name]) => !GIT_VARIABLE.test(name)),
		),
		GIT_CONFIG_GLOBAL: path.join(root, "no-git-config"),
		GIT_CONFIG_NOSYSTEM: "1",
		XDG_CONFIG_HOME: path.join(root, "no-xdg-config"),
	};
}
