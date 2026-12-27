import path from "node:path";

import { createConfig } from "../../dependency-cruiser.shared.ts";

const ROOT = "packages/vitest-utils";
const SOURCE = `${ROOT}/src`;

export default createConfig({
	fileSystemSeam: [
		`${SOURCE}/file-system/fixtures.ts`,
		`${SOURCE}/file-system/memory-file-system.ts`,
		`${SOURCE}/file-system/temporary-directory.ts`,
		`${SOURCE}/integration.ts`,
		`${SOURCE}/setup/no-disk-write.ts`,
	],
	projectRoot: ROOT,
	rules: [
		{
			name: "production-imports-implementation-not-barrel",
			from: {
				path: `^${SOURCE}/`,
				pathNot: "[.]spec(?:-d)?[.]ts$",
			},
			severity: "error",
			to: {
				path: `^${SOURCE}/index[.]ts$`,
			},
		},
	],
	sourceRoots: [SOURCE],
	testRoot: `${ROOT}/test`,
	tsConfig: path.join(import.meta.dirname, "tsconfig.json"),
});
