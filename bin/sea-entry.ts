import process from "node:process";

import { answerDirectoryCheck } from "../src/backends/studio/directory-access.ts";
import { main } from "../src/cli.ts";
import { nodeFileSystem } from "../src/file-system/file-system.ts";
import { markSeaBuild } from "../src/process/sea.ts";

if (
	!answerDirectoryCheck({
		args: process.argv.slice(2),
		fileSystem: nodeFileSystem,
		stdout: process.stdout,
	})
) {
	markSeaBuild();

	void main();
}
