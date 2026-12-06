import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import nodeProcess from "node:process";

export interface GitRepository {
	commit: (message: string) => void;
	git: (...args: Array<string>) => void;
	remove: (relativePath: string) => void;
	write: (relativePath: string, source: string) => void;
}

const GIT_IDENTITY = ["-c", "user.name=jest-roblox", "-c", "user.email=jest-roblox@example.com"];

export function initGitRepository(root: string): GitRepository {
	const environment = isolatedGitEnvironment(root);
	function git(...args: Array<string>): void {
		execFileSync("git", [...GIT_IDENTITY, ...args], {
			cwd: root,
			env: environment,
			stdio: "pipe",
			timeout: 15_000,
			windowsHide: true,
		});
	}

	git("init", "--quiet", "--initial-branch=main");
	return {
		commit: (message) => {
			git("add", "--all");
			git("commit", "--quiet", "--message", message);
		},
		git,
		remove: (relativePath) => {
			fs.rmSync(path.join(root, relativePath));
		},
		write: (relativePath, source) => {
			fs.mkdirSync(path.dirname(path.join(root, relativePath)), { recursive: true });
			fs.writeFileSync(path.join(root, relativePath), source);
		},
	};
}

function isolatedGitEnvironment(root: string): NodeJS.ProcessEnv {
	return {
		...Object.fromEntries(
			Object.entries(nodeProcess.env).filter(([name]) => !name.startsWith("GIT_")),
		),
		GIT_CONFIG_GLOBAL: path.join(root, ".git", "no-global-config"),
		GIT_CONFIG_NOSYSTEM: "1",
	};
}
