import { execFileSync } from "node:child_process";

function whichLute(): string {
	try {
		return execFileSync("mise", ["which", "lute"], {
			encoding: "utf-8",
			windowsHide: true,
		}).trim();
	} catch {
		return "lute";
	}
}

export const LUTE_BINARY = whichLute();
