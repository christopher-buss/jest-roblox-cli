/** A Luau file imported as text. */
declare module "*.luau" {
	/** Source text of the file. */
	const content: string;
	export default content;
}

/** The source map of a Luau file, imported as text. */
declare module "*.luau.map" {
	/** Text of the map. */
	const content: string;
	export default content;
}
