/** Host-only Type Test config, at root and per-project `test:`. */
export interface TypecheckConfig {
	/** Enable Type Tests; other fields do not enable them. Default `false`. */
	enabled?: boolean | undefined;
	/** Globs excluded from Type Test discovery. */
	exclude?: Array<string> | undefined;
	/**
	 * Hide non-test source errors that do not stop the type check. Default
	 * `false`.
	 */
	ignoreSourceErrors?: boolean | undefined;
	/** Type Test globs; derived from the runtime `include` when unset. */
	include?: Array<string> | undefined;
	/** Run only Type Tests; implies `enabled`. Default `false`. */
	only?: boolean | undefined;
	/**
	 * Milliseconds to wait for the TypeScript checker to start. Default
	 * `10000`.
	 */
	spawnTimeout?: number | undefined;
	/** Custom tsconfig used for type checking (root-only in projects mode). */
	tsconfig?: string | undefined;
}

export interface TypecheckCliOptions {
	enabled?: boolean | undefined;
	only?: boolean | undefined;
	tsconfig?: string | undefined;
}

export interface TypecheckLayers {
	cli?: TypecheckCliOptions | undefined;
	project?: TypecheckConfig | undefined;
	root?: TypecheckConfig | undefined;
}

export interface ResolvedTypecheckConfig {
	enabled: boolean;
	exclude?: Array<string> | undefined;
	ignoreSourceErrors?: boolean | undefined;
	include?: Array<string> | undefined;
	only: boolean;
	spawnTimeout?: number | undefined;
	tsconfig?: string | undefined;
}

export function toTypecheckCliOptions(cli: {
	typecheck?: boolean | undefined;
	typecheckOnly?: boolean | undefined;
	typecheckTsconfig?: string | undefined;
}): TypecheckCliOptions {
	return { enabled: cli.typecheck, only: cli.typecheckOnly, tsconfig: cli.typecheckTsconfig };
}

export function resolveTypecheckConfig({
	cli = {},
	project = {},
	root = {},
}: TypecheckLayers): ResolvedTypecheckConfig {
	const isOnly = cli.only ?? project.only ?? root.only ?? false;
	const isEnabled = (cli.enabled ?? project.enabled ?? root.enabled ?? false) || isOnly;

	const resolved: ResolvedTypecheckConfig = { enabled: isEnabled, only: isOnly };

	const include = project.include ?? root.include;
	if (include !== undefined) {
		resolved.include = include;
	}

	const exclude = project.exclude ?? root.exclude;
	if (exclude !== undefined) {
		resolved.exclude = exclude;
	}

	const shouldIgnoreSourceErrors = project.ignoreSourceErrors ?? root.ignoreSourceErrors;
	if (shouldIgnoreSourceErrors !== undefined) {
		resolved.ignoreSourceErrors = shouldIgnoreSourceErrors;
	}

	const spawnTimeout = project.spawnTimeout ?? root.spawnTimeout;
	if (spawnTimeout !== undefined) {
		resolved.spawnTimeout = spawnTimeout;
	}

	const tsconfig = cli.tsconfig ?? project.tsconfig ?? root.tsconfig;
	if (tsconfig !== undefined) {
		resolved.tsconfig = tsconfig;
	}

	return resolved;
}
