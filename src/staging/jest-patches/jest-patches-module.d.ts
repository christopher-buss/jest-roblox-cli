/** Built by `loaders/jest-patches.mjs`. */
declare module "virtual:jest-patches" {
	/** One `.patch` file of the Jest Patches. */
	const jestPatches: ReadonlyArray<{
		/** Path of the file relative to `patches/`. */
		readonly path: string;
		/** Text of the git-style diff. */
		readonly text: string;
	}>;
	export default jestPatches;
}
