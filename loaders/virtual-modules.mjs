import { buildIstanbulHtmlAssetsModule, ISTANBUL_HTML_ASSETS_ID } from "./istanbul-html-assets.mjs";
import {
	buildRunnerPluginSourcesModule,
	RUNNER_PLUGIN_SOURCES_ID,
} from "./runner-plugin-sources.mjs";

const VIRTUAL_MODULES = {
	[ISTANBUL_HTML_ASSETS_ID]: buildIstanbulHtmlAssetsModule,
	[RUNNER_PLUGIN_SOURCES_ID]: buildRunnerPluginSourcesModule,
};

export function isVirtualModule(id) {
	return Object.hasOwn(VIRTUAL_MODULES, id);
}

export function buildVirtualModule(id) {
	return VIRTUAL_MODULES[id]();
}

export function virtualModulesPlugin() {
	return {
		name: "virtual-modules",
		load(id) {
			return isVirtualModule(id) ? buildVirtualModule(id) : undefined;
		},
		resolveId(id) {
			return isVirtualModule(id) ? { id, external: false } : undefined;
		},
	};
}
