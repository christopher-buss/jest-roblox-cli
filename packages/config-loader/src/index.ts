export { CONFIG_EXTENSIONS } from "./config-files.ts";
export {
	type LuauDocumentationClass,
	type LuauTypesOptions,
	renderLuauConfigTypes,
	type SchemaNode,
	type TypeSchema,
} from "./config-types/luau-module.ts";
export {
	ensureLuauConfigTypes,
	TYPEDEFS_FOLDER,
	type TypedefsLocation,
	writeLuauConfigTypes,
} from "./config-types/typedefs.ts";
export type { ConfigFunction, ConfigRecord, ConfigValue } from "./config-value.ts";
export { mergeLayers, type Overlay } from "./layers/merge.ts";
export {
	type ConfigSchema,
	type ConfigSource,
	type LoadedConfig,
	loadConfigAsync,
	loadConfigListAsync,
	type LoadRequest,
} from "./load.ts";
export type { ChildProcessRunner, ConfigPorts, FileSystem, TypesFileSystem } from "./ports.ts";
