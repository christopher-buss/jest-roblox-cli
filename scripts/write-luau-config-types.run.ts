import { writeConfigTypesModuleAsync } from "@isentinel/config-loader/scripts/write-luau-config-types";

import path from "node:path";

await writeConfigTypesModuleAsync({
	packageRoot: path.dirname(import.meta.dirname),
	renderAsync: async () => {
		const { renderConfigTypes } = await import("./luau-config-types.ts");
		return renderConfigTypes();
	},
});
