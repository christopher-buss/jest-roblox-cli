import process from "node:process";
import { isSea } from "node:sea";

const SEA_ENV = "JEST_ROBLOX_SEA";

export function markSeaBuild(): void {
	process.env[SEA_ENV] = "true";
}

export function isSeaBuild(): boolean {
	return process.env[SEA_ENV] === "true";
}

export function isSeaExecutable(): boolean {
	return isSea();
}
