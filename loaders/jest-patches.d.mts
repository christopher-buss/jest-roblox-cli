/** Specifier of the virtual module that lists the Jest Patches. */
export const JEST_PATCHES_ID: "virtual:jest-patches";

/**
 * The source of the module `JEST_PATCHES_ID` stands for: a default export
 * listing each `.patch` file in a package folder of `patches/@rbxts-js/` as
 * `{ path, text }`, with `path` relative to `patches/`.
 */
export function buildJestPatchesModule(): string;
