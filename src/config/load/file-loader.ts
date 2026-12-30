import {
	type ConfigPorts,
	type ConfigRecord,
	type ConfigSource,
	type ConfigValue,
	loadConfigAsync,
	type LoadedConfig,
} from "@isentinel/config-loader";

import { type } from "arktype";
import { createRequire } from "node:module";
import * as os from "node:os";
import type { Except } from "type-fest";

import packageJson from "../../../package.json" with { type: "json" };
import { errorMessage } from "../../errors/error-message.ts";
import { type FileSystem, nodeFileSystem } from "../../file-system/file-system.ts";
import { type ChildProcessRunner, nodeChildProcessRunner } from "../../process/child-process.ts";
import { isSeaBuild } from "../../process/sea.ts";
import { ensureLuauConfigTypes } from "../luau-config/type.ts";

/** The collaborators a config file load reaches. */
export interface ConfigFileSeams {
	/** How a Luau config that holds code runs lute. */
	childProcess?: ChildProcessRunner;
	/** Where config files are found and read. */
	fileSystem?: FileSystem;
	/** The home folder the Luau config types are written under. */
	homeDirectory?: string;
	/** Imports a script or JSON config file and gives its default export. */
	importScript?: ConfigPorts["importScript"];
	/** The folder lute's bootstrap is written under. */
	temporaryDirectory?: string;
}

interface ConfigFileRequest {
	readonly base?: object;
	readonly configFile?: string | undefined;
	readonly cwd: string;
	readonly seams: ConfigFileSeams;
}

interface TypedLuteRunner {
	readonly childProcess: Pick<ChildProcessRunner, "execFile">;
	readonly typesFailure: () => Error | undefined;
}

const LUTE_VARIABLE = "JEST_ROBLOX_LUTE_PATH";

const configModuleSchema = type({ default: "object" });
const configExportSchema = type("object").as<ConfigRecord>();

export async function loadConfigFileAsync<T extends object>(
	source: Except<ConfigSource<T>, "luteVariable">,
	{ base, configFile, cwd, seams }: ConfigFileRequest,
): Promise<LoadedConfig<T> | undefined> {
	const { ports, typesFailure } = portsOf(seams);

	try {
		return await loadConfigAsync(
			{ ...source, luteVariable: LUTE_VARIABLE },
			{
				// Stryker disable next-line ConditionalExpression: the loader spreads the base, so an undefined base reads as no base
				...(base === undefined ? {} : { base }),
				configFile,
				cwd,
				ports,
			},
		);
	} catch (err) {
		const failure = typesFailure();
		if (failure === undefined) {
			throw err;
		}

		throw new Error(`${errorMessage(err)}\n${failure.message}`, { cause: err });
	}
}

function writeTypesBeforeLute(
	childProcess: ChildProcessRunner,
	location: { fileSystem: FileSystem; homeDirectory: string },
): TypedLuteRunner {
	let typesFailure: Error | undefined;
	let hasEnsuredTypes = false;
	const execFile = new Proxy(childProcess.execFile, {
		// eslint-disable-next-line better-max-params/better-max-params -- ProxyHandler fixes the apply trap signature.
		apply(target, thisArgument, argumentsList: Parameters<ChildProcessRunner["execFile"]>) {
			if (!hasEnsuredTypes) {
				hasEnsuredTypes = true;
				typesFailure = ensureLuauConfigTypes({ ...location, version: packageJson.version });
			}

			return Reflect.apply(target, thisArgument, argumentsList);
		},
	});

	return { childProcess: { execFile }, typesFailure: () => typesFailure };
}

async function seaImportScriptAsync(file: string, fileSystem: FileSystem): Promise<ConfigValue> {
	const exported: unknown = file.endsWith(".json")
		? JSON.parse(await fileSystem.promises.readFile(file, "utf-8"))
		: createRequire(file)(file);
	const module = configModuleSchema(exported);
	const result = configExportSchema(module instanceof type.errors ? exported : module.default);
	if (result instanceof type.errors) {
		throw new TypeError(`${file} must export a config object`);
	}

	return result;
}

function portsOf(seams: ConfigFileSeams): {
	ports: Partial<ConfigPorts>;
	typesFailure: () => Error | undefined;
} {
	const settled = {
		childProcess: nodeChildProcessRunner,
		fileSystem: nodeFileSystem,
		homeDirectory: os.homedir(),
		...seams,
	};
	const { fileSystem, homeDirectory } = settled;
	const { childProcess, typesFailure } = writeTypesBeforeLute(settled.childProcess, {
		fileSystem,
		homeDirectory,
	});
	const importScript =
		seams.importScript ??
		(isSeaBuild() ? async (file: string) => seaImportScriptAsync(file, fileSystem) : undefined);
	const ports: Partial<ConfigPorts> = { childProcess, fileSystem };
	if (importScript !== undefined) {
		ports.importScript = importScript;
	}

	if (seams.temporaryDirectory !== undefined) {
		ports.temporaryDirectory = seams.temporaryDirectory;
	}

	return { ports, typesFailure };
}
