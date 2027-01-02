/** Context Node passes to a `resolve` hook. */
interface ResolveContext {
	/** Export conditions of the import. */
	conditions?: Array<string>;
	/** Import attributes, such as `type`. */
	importAttributes?: Record<string, string>;
	/** URL of the module that imports the specifier. */
	parentURL?: string;
}

/** Result of a `resolve` hook. */
interface ResolveResult {
	/** Format hint passed on to the `load` hook. */
	format?: string;
	/** Resolved module URL. */
	url: string;
}

/** The next `resolve` hook in Node's chain. */
type NextResolve = (specifier: string, context: ResolveContext) => ResolveResult;

/** Context Node passes to a `load` hook. */
interface LoadContext {
	/** Export conditions of the import. */
	conditions?: Array<string>;
	/** Format hint from the `resolve` hook. */
	format?: string;
	/** Import attributes, such as `type`. */
	importAttributes?: Record<string, string>;
}

/** Result of a `load` hook. */
interface LoadResult {
	/** Module format Node evaluates the source as. */
	format: string;
	/** True when no later `load` hook runs. */
	shortCircuit?: boolean;
	/** Module source text. */
	source: string;
}

/** The next `load` hook in Node's chain. */
type NextLoad = (url: string, context: LoadContext) => LoadResult;

/**
 * Node `resolve` hook that marks `.luau` and `.lua` files and the CLI's virtual
 * modules for the `load` hook.
 * @param specifier - Specifier being imported.
 * @param context - Resolve context from Node.
 * @param nextResolve - Next hook in the chain.
 * @returns The resolved URL, with a format hint for files this loader serves.
 */
export function resolve(
	specifier: string,
	context: ResolveContext,
	nextResolve: NextResolve,
): ResolveResult;

/**
 * Node `load` hook that serves a Luau file as a module whose default export is
 * its text, and serves the CLI's virtual modules.
 * @param url - Resolved module URL.
 * @param context - Load context from Node.
 * @param nextLoad - Next hook in the chain.
 * @returns The module source, or the next hook's result for other files.
 */
export function load(url: string, context: LoadContext, nextLoad: NextLoad): LoadResult;
