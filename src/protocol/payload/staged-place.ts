export const STAGE_KEY = "__pkg_stage";

export const SHARED_POOL_NAME = "__shared";

export const SHARED_POOL_ATTRIBUTE = "JestSharedPoolKey";

export const RUN_CONTEXT_ATTRIBUTE = "JestRunContextScripts";

export const NESTED_PINNED_CLASSES: Readonly<Record<string, ReadonlyArray<string>>> = {
	StarterPlayer: ["StarterCharacterScripts", "StarterPlayerScripts"],
	Workspace: ["Terrain"],
};
