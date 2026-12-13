import fs from "node:fs";
import path from "node:path";

import { createTestTemporaryDirectory } from "#src/integration.ts";
import { describeFileSystemContract } from "#test/helpers/contract/file-system.ts";

describeFileSystemContract("node:fs", {
	create: ({ onTestFinished }) => {
		const root = createTestTemporaryDirectory({ onTestFinished, prefix: "fs-contract-" });
		return {
			caseSensitive: !fs.existsSync(root.toUpperCase()),
			fileSystem: fs,
			paths: path,
			root,
		};
	},
	knownGaps: [],
});
