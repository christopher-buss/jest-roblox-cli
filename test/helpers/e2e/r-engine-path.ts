import { execFileSync } from "node:child_process";
import * as path from "node:path";

export function resolveRenginePath(timeout: number): string {
	return execFileSync("mise", ["which", "r-engine"], {
		cwd: path.resolve(import.meta.dirname, "../../.."),
		encoding: "utf-8",
		timeout,
		windowsHide: true,
	}).trim();
}
