import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import { describe, it } from "vitest";

import { createResolvedConfig } from "#test/helpers/unit/resolved-config.ts";
import type { BuildImplicitProjectOptions } from "../../config/projects/implicit-project.ts";
import { buildImplicitProject } from "./implicit-project.ts";

describe(buildImplicitProject, () => {
	it("should retain the run layer's implicit project entry point", ({ expect }) => {
		expect.assertions(1);

		const options = {
			config: createResolvedConfig({ luauRoots: ["out"], rootDir: "/pkg" }),
			fileSystem: createMemoryFileSystem().fileSystem,
			rojoTree: { $className: "DataModel", ReplicatedStorage: { Pkg: { $path: "out" } } },
			tsconfigReader: () => null,
		} satisfies BuildImplicitProjectOptions;

		expect(buildImplicitProject(options).projects).toStrictEqual(["ReplicatedStorage/Pkg"]);
	});
});
