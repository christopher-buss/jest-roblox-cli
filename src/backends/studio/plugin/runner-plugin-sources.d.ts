/** Built by `loaders/runner-plugin-sources.mjs`. */
declare module "virtual:runner-plugin-sources" {
	/** One file, by its path relative to the package root. */
	const runnerPluginSources: ReadonlyArray<{
		/** Path of the file relative to the plugin root. */
		readonly path: string;
		/** Luau source of the file. */
		readonly text: string;
	}>;
	export default runnerPluginSources;
}
