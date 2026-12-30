import { createTestTemporaryDirectory } from "@isentinel/dev-vitest-utils/integration";

import fs from "node:fs";
import path from "node:path";

import { readPlaceFile } from "#src/upload/file-system.ts";
import { describePlaceFileContract } from "#test/helpers/contract/place-file.ts";

describePlaceFileContract("node:fs", ({ onTestFinished }, bytes) => {
	const directory = createTestTemporaryDirectory({ onTestFinished, prefix: "roblox-runner-" });
	const filePath = path.join(directory, "test.rbxl");
	fs.writeFileSync(filePath, bytes);
	return { filePath, readFile: readPlaceFile };
});
