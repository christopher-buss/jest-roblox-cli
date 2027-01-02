import source from "../run-once.bundled.luau";

/**
 * Luau source of a module that runs Jest once with this CLI's runtime patches.
 * Its `run(callingScript, config, progress)` returns an outcome whose
 * `jestOutput` is JSON: `success`, then `value` with the Jest aggregated
 * results, or `err` with `runner.code` on failure. Its `errorCodes` lists the
 * `runner.code` values.
 */
export const RUN_ONCE_SOURCE: string = source;
