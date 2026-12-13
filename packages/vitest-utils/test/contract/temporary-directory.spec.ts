import fs from "node:fs";
import os from "node:os";

import { createTemporaryDirectory, createTestTemporaryDirectory } from "#src/integration.ts";
import { describeTemporaryDirectoryContract } from "#test/helpers/contract/file-system.ts";

describeTemporaryDirectoryContract("node:fs", {
	create: () => {
		return {
			createTemporaryDirectory,
			createTestTemporaryDirectory,
			fileSystem: fs,
			root: fs.realpathSync(os.tmpdir()),
		};
	},
});
