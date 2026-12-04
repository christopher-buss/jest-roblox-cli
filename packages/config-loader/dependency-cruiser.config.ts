import path from "node:path";

import { createDependencyCruiserConfig } from "../../dependency-cruiser.shared.ts";

const PROJECT_ROOT = "packages/config-loader";

export default createDependencyCruiserConfig({
	fileSystemSeam: `${PROJECT_ROOT}/src/ports.ts`,
	projectRoot: PROJECT_ROOT,
	rules: [],
	sourceRoots: [`${PROJECT_ROOT}/src`],
	testRoot: `${PROJECT_ROOT}/test`,
	tsConfig: path.join(import.meta.dirname, "tsconfig.json"),
});
