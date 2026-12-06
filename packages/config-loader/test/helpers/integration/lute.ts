import { spawnSync } from "node:child_process";

const lute = spawnSync("mise", ["which", "lute"], {
	encoding: "utf-8",
	timeout: 10_000,
	windowsHide: true,
});

export const LUTE_BINARY = lute.status === 0 ? lute.stdout.trim() : "lute";
