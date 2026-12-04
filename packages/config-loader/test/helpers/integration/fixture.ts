import { createTemporaryDirectory } from "@isentinel/dev-vitest-utils/integration";

import fs from "node:fs";
import path from "node:path";

export function fixture(files: Record<string, string>): string {
	const directory = createTemporaryDirectory("config-loader-");
	for (const [fileName, contents] of Object.entries(files)) {
		write(directory, fileName, contents);
	}

	return directory;
}

function write(directory: string, fileName: string, contents: string): string {
	const filePath = path.join(directory, fileName);
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	fs.writeFileSync(filePath, contents);
	return filePath;
}
