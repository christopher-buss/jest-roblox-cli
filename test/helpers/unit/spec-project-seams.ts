import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import type { Mock } from "vitest";
import { vi } from "vitest";

import type { ProjectConfigInput } from "#src/config/projects/config-file.ts";
import type { FileSystem } from "#src/file-system/file-system.ts";

export interface ProjectSeamStubs {
	importScript: Mock<SeamOf<"importScript">>;
	resolveTsconfigDirectories: Mock<SeamOf<"resolveTsconfigDirectories">>;
	seams: ProjectConfigInput & { fileSystem: FileSystem };
}

type SeamOf<K extends keyof ProjectConfigInput> = NonNullable<ProjectConfigInput[K]>;

export function createProjectSeams(): ProjectSeamStubs {
	const importScript = vi.fn<SeamOf<"importScript">>();
	const resolveTsconfigDirectories = vi.fn<SeamOf<"resolveTsconfigDirectories">>();
	resolveTsconfigDirectories.mockReturnValue({ outDir: "out", rootDir: "src" });
	const { fileSystem } = createMemoryFileSystem();

	return {
		importScript,
		resolveTsconfigDirectories,
		seams: {
			fileSystem: {
				...fileSystem,
				existsSync: (file) => String(file).endsWith(".ts") || fileSystem.existsSync(file),
				statSync: fromAny((...args: Parameters<typeof fileSystem.statSync>) => {
					return String(args[0]).endsWith(".ts")
						? { isDirectory: () => false, isFile: () => true }
						: fileSystem.statSync(...args);
				}),
			},
			importScript,
			resolveTsconfigDirectories,
		},
	};
}
