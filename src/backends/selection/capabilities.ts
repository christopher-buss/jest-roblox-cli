import type { BackendKind } from "../interface.ts";

export interface BackendCapabilities {
	readonly opensPlaceFile: boolean;
	readonly vmParallelRefusal?: string;
	readonly workspaceRefusal?: string;
}

export const BACKEND_CAPABILITIES: Readonly<Record<BackendKind, BackendCapabilities>> = {
	"open-cloud": {
		opensPlaceFile: true,
		vmParallelRefusal:
			"--experimental-vm-parallel is Studio-only: an Open Cloud session has no " +
			"second Luau VM to run a project in. Use --parallel to shard the run " +
			"across Open Cloud sessions instead.",
	},
	"r-engine": {
		opensPlaceFile: true,
		vmParallelRefusal:
			"--experimental-vm-parallel is Studio-only: use --workers to size the r-engine batch.",
	},
	"studio": { opensPlaceFile: false },
	"studio-cli": { opensPlaceFile: true },
	"studio-mcp": {
		opensPlaceFile: true,
		vmParallelRefusal:
			"--experimental-vm-parallel needs the Studio plugin: the studio-mcp backend runs " +
			"one Luau VM in each Headless Studio place.",
		workspaceRefusal: "The studio-mcp backend does not support workspace runs",
	},
};
