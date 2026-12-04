import { writeConfigTypesModuleAsync } from "@isentinel/config-loader/scripts/write-luau-config-types";

import path from "node:path";

await writeConfigTypesModuleAsync({
	packageRoot: path.dirname(import.meta.dirname),
	renderAsync: async () => {
		const { renderConfigTypes } = await import("../src/config/luau-config/render.ts");
		return renderConfigTypes();
	},
});
