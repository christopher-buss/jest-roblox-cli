import { loadFixtures } from "@isentinel/dev-vitest-utils/integration";

import { type } from "arktype";
import path from "node:path";
import process from "node:process";

import type { RunProjectsOptions } from "#src/api.ts";
import { writeRbxtsCompiledOutput } from "#test/helpers/integration/rbxts-compiled-fixture.ts";

type MemoryFixture = ReturnType<typeof loadFixtures>;
type FileSystem = NonNullable<RunProjectsOptions["fileSystem"]>;
type TsconfigReader = NonNullable<RunProjectsOptions["tsconfigReader"]>;

const tsconfigSchema = type({
	"compilerOptions?": { "outDir?": "string", "rootDir?": "string" },
});

export function loadRbxtsFixture(fixturePath: string): MemoryFixture {
	const memory = loadFixtures(fixturePath);
	writeRbxtsCompiledOutput(fixturePath, memory.fileSystem);
	return memory;
}

export function createMemoryTsconfigReader(fileSystem: FileSystem): TsconfigReader {
	return (searchPath = process.cwd(), configName = "tsconfig.json") => {
		let directory = path.resolve(searchPath);
		while (fileSystem.existsSync(directory)) {
			const candidate = path.join(directory, configName);
			if (fileSystem.existsSync(candidate)) {
				return {
					config: tsconfigSchema.assert(
						JSON.parse(fileSystem.readFileSync(candidate, "utf-8")),
					),
					path: candidate,
				};
			}

			const parent = path.dirname(directory);
			if (parent === directory) {
				return null;
			}

			directory = parent;
		}

		return null;
	};
}
