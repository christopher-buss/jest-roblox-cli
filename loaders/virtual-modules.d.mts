/**
 * Tells whether a specifier names one of the CLI's virtual modules.
 * @param id - Module specifier to test.
 * @returns True when `buildVirtualModule` can build the module.
 */
export function isVirtualModule(id: string): boolean;

/**
 * The source of the virtual module `id` names.
 * @param id - Virtual module specifier.
 * @returns Module source text.
 */
export function buildVirtualModule(id: string): string;

/**
 * A bundler plugin that serves the CLI's virtual modules.
 * @returns Plugin hooks that resolve and load each virtual module.
 */
export function virtualModulesPlugin(): {
	/**
	 * Returns the source of a virtual module, or `undefined` for any other id.
	 */
	load: (id: string) => string | undefined;
	/** Plugin name the bundler reports. */
	name: string;
	/** Claims a virtual module id, or returns `undefined` for any other id. */
	resolveId: (id: string) =>
		| undefined
		| {
				/**
				 * Always false: the module is bundled, not left as an import.
				 */
				external: false;
				/** The virtual module id, unchanged. */
				id: string;
		  };
};
