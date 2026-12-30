import * as path from "node:path";

const DEFAULT_SYSTEM_ROOT = "C:\\Windows";

export function windowsSystemTool(environment: NodeJS.ProcessEnv, fileName: string): string {
	const systemRoot = environment["SystemRoot"];
	const root = systemRoot === undefined || systemRoot === "" ? DEFAULT_SYSTEM_ROOT : systemRoot;
	return path.win32.join(root, "System32", fileName);
}
