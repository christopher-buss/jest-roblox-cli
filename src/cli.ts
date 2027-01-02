import * as os from "node:os";
import process from "node:process";

import { applyRunSelection, parseArgs } from "./cli/args.ts";
import { printError } from "./cli/errors.ts";
import { renderHelp } from "./cli/help.ts";
import { ConfigError } from "./config/errors.ts";
import { loadConfig } from "./config/load/loader.ts";
import { mergeCliWithConfig } from "./config/merge/merge.ts";
import type { CliOptions, ResolvedConfig } from "./config/resolved/resolved-config.ts";
import {
	INFRASTRUCTURE_EXIT_CODE,
	isInfrastructureFailure,
} from "./errors/infrastructure-failure.ts";
import type { FileSystem } from "./file-system/file-system.ts";
import { nodeFileSystem } from "./file-system/file-system.ts";
import { outputRunAsync } from "./output/output.ts";
import { createStdoutRunProgress } from "./progress/reporter.ts";
import type { RunResult } from "./results/run-result-types.ts";
import { runMergedJestRobloxAsync } from "./run/run-entry.ts";
import { withRunLogAsync } from "./run/run-log.ts";
import { aliasVersionWarning, formatSetupOutcome, runSetup, SETUP_COMMAND } from "./setup/setup.ts";
import {
	NODE_STUDIO_HOST_DEPENDENCIES,
	runStudioHostCommandAsync,
	STUDIO_HOST_COMMAND,
	type StudioHostCommandDependencies,
} from "./studio-host/command.ts";
import {
	NODE_SIGN_IN_DEPENDENCIES,
	runStudioSignInCommandAsync,
	type SignInCommandDependencies,
	STUDIO_SIGN_IN_COMMAND,
} from "./studio-sign-in/command.ts";
import { VERSION } from "./version.ts";

export { runStudioHostAsync, type StudioHostServer } from "./studio-host/command.ts";
export { runStudioSignInAsync } from "./studio-sign-in/command.ts";

/** Everything the invocation reaches the outside world through. */
export interface CliDependencies {
	/** File system for config, output and artifacts. */
	fileSystem?: FileSystem;
	/** Home folder that setup writes the type module under. */
	homeDirectory?: string;
	/** Loads the package config. */
	loadConfig?: typeof loadConfig;
	/** Writes the run result to the configured sinks. */
	outputRun?: typeof outputRunAsync;
	/** Runs the tests. */
	runJestRoblox?: typeof runMergedJestRobloxAsync;
	/** Machine access for the `studio-host` command. */
	studioHost?: StudioHostCommandDependencies;
	/** Machine access for the `studio-sign-in` command. */
	studioSignIn?: SignInCommandDependencies;
}

type ResolvedCliDependencies = Required<CliDependencies>;

interface ReportedRun {
	exitCode: number;
	output: RunResult["output"];
}

const NODE_DEPENDENCIES = {
	fileSystem: nodeFileSystem,
	homeDirectory: os.homedir(),
	loadConfig,
	outputRun: outputRunAsync,
	runJestRoblox: runMergedJestRobloxAsync,
	studioHost: NODE_STUDIO_HOST_DEPENDENCIES,
	studioSignIn: NODE_SIGN_IN_DEPENDENCIES,
} satisfies ResolvedCliDependencies;

/**
 * Run one CLI invocation and catch any error it throws.
 * @param args - Arguments after the executable and script path.
 * @param dependencies - Overrides for the Node dependencies.
 * @returns The process exit code.
 */
export async function runAsync(
	args: Array<string>,
	dependencies?: CliDependencies,
): Promise<number> {
	try {
		const resolved = { ...NODE_DEPENDENCIES, ...dependencies };
		return await (runStudioCommandAsync(args, resolved) ?? runInnerAsync(args, resolved));
	} catch (err) {
		printError(err);
		return isInfrastructureFailure(err) ? INFRASTRUCTURE_EXIT_CODE : 2;
	}
}

/**
 * Run the CLI on `process.argv` and exit after cleanup if Studio was interrupted.
 * @param dependencies - Overrides for the Node dependencies.
 */
export async function main(dependencies?: CliDependencies): Promise<void> {
	const previousExitCode = process.exitCode;
	const exitCode = await runAsync(process.argv.slice(2), dependencies);
	if (process.exitCode === previousExitCode) {
		process.exitCode = exitCode;
	} else {
		process.exit(process.exitCode);
	}
}

function runStudioCommandAsync(
	args: Array<string>,
	dependencies: ResolvedCliDependencies,
): Promise<number> | undefined {
	if (args[0] === STUDIO_HOST_COMMAND) {
		return runStudioHostCommandAsync(args.slice(1), dependencies.studioHost);
	}

	if (args[0] === STUDIO_SIGN_IN_COMMAND) {
		return runStudioSignInCommandAsync(args.slice(1), dependencies.studioSignIn);
	}

	return undefined;
}

function runSetupCommand({ fileSystem, homeDirectory }: ResolvedCliDependencies): number {
	const outcome = runSetup({ cwd: process.cwd(), fileSystem, homeDirectory, version: VERSION });
	if (outcome.kind === "unreadable") {
		throw new ConfigError(
			`Failed to read ${outcome.configFile}: ${outcome.problem}`,
			`Fix the file and run setup again, or add this entry to its "aliases" by hand: ${outcome.entry}`,
		);
	}

	process.stdout.write(formatSetupOutcome(outcome));
	return 0;
}

async function dispatchResultAsync({
	dependencies: { fileSystem, outputRun },
	result,
}: {
	dependencies: ResolvedCliDependencies;
	result: RunResult;
}): Promise<number> {
	if (result.validationMessage !== undefined) {
		process.stderr.write(result.validationMessage);
	}

	if (result.validationExitCode !== undefined) {
		return result.validationExitCode;
	}

	if (result.output === undefined) {
		return 0;
	}

	return outputRun({ dependencies: { fileSystem }, result });
}

async function runReportedAsync({
	cli,
	config,
	dependencies,
}: {
	cli: CliOptions;
	config: ResolvedConfig;
	dependencies: ResolvedCliDependencies;
}): Promise<ReportedRun> {
	const progress = createStdoutRunProgress();
	try {
		const result = await dependencies.runJestRoblox({
			cli,
			config,
			fileSystem: dependencies.fileSystem,
			progress,
		});
		const exitCode = await dispatchResultAsync({ dependencies, result });
		return { exitCode, output: result.output };
	} finally {
		progress.finish();
	}
}

async function runLoggedAsync({
	cli,
	config,
	dependencies,
}: {
	cli: CliOptions;
	config: ResolvedConfig;
	dependencies: ResolvedCliDependencies;
}): Promise<number> {
	const { fileSystem } = dependencies;
	const reported = await withRunLogAsync(
		{
			config,
			fileSystem,
			runTarget: ({ output }) => output,
			streams: { stderr: process.stderr, stdout: process.stdout },
		},
		async () => runReportedAsync({ cli, config, dependencies }),
	);
	return reported.exitCode;
}

function printAliasVersionWarning(fileSystem: FileSystem): void {
	const warning = aliasVersionWarning({ cwd: process.cwd(), fileSystem, version: VERSION });
	if (warning !== undefined) {
		process.stderr.write(warning);
	}
}

async function runInnerAsync(
	args: Array<string>,
	dependencies: ResolvedCliDependencies,
): Promise<number> {
	const parsed = parseArgs(args);

	if (parsed.help === true) {
		console.log(renderHelp());
		return 0;
	}

	if (parsed.version === true) {
		console.log(VERSION);
		return 0;
	}

	if (parsed.files?.[0] === SETUP_COMMAND) {
		return runSetupCommand(dependencies);
	}

	const { fileSystem } = dependencies;
	printAliasVersionWarning(fileSystem);

	const loadedConfig = await dependencies.loadConfig({
		configPath: parsed.config,
		cwd: parsed.workspaceRoot,
		fileSystem,
	});
	const cli = applyRunSelection(parsed, loadedConfig);
	const config = mergeCliWithConfig(cli, loadedConfig);

	return runLoggedAsync({ cli, config, dependencies });
}
