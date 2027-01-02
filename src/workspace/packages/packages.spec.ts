import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import * as path from "node:path";
import process from "node:process";
import { describe, it, vi } from "vitest";

import type { ChildProcessRunner } from "../../process/child-process.ts";
import { resolvePackages } from "./packages.ts";

const ROOT = path.resolve("/repo");

function makeDependencies(seed: Record<string, string> = {}) {
	const { fileSystem } = createMemoryFileSystem(seed, ROOT);
	const childProcess: ChildProcessRunner = fromAny({
		execFileSync: vi.fn<ChildProcessRunner["execFileSync"]>(),
	});
	return { childProcess, fileSystem, platform: "linux" as const };
}

describe(resolvePackages, () => {
	it("should enumerate packages under a declared workspace.packages glob", ({ expect }) => {
		expect.assertions(1);

		const resolved = resolvePackages({
			cli: {},
			dependencies: makeDependencies({
				[path.join(ROOT, "pkgs/a/jest.config.ts")]: "export default {};",
				[path.join(ROOT, "pkgs/a/package.json")]: '{"name":"a"}',
			}),
			workspace: { packages: ["pkgs/*"], root: ROOT },
		});

		expect(resolved).toMatchObject({ kind: "selected", packageInfos: [{ name: "a" }] });
	});

	it("should name the declared glob when it selects nothing", ({ expect }) => {
		expect.assertions(1);

		const resolved = resolvePackages({
			cli: {},
			dependencies: makeDependencies(),
			workspace: { packages: ["pkgs/*"], root: ROOT },
		});

		expect(resolved).toMatchObject({
			kind: "error",
			message: expect.stringContaining("Widen `workspace.packages`"),
		});
	});

	it("should name pnpm-workspace.yaml when discovery selects nothing", ({ expect }) => {
		expect.assertions(1);

		vi.spyOn(process, "cwd").mockReturnValue(ROOT);
		const resolved = resolvePackages({
			cli: {},
			dependencies: makeDependencies({
				[path.join(ROOT, "pnpm-workspace.yaml")]: "packages:\n  - packages/*\n",
			}),
			workspace: undefined,
		});

		expect(resolved).toMatchObject({
			kind: "error",
			message: expect.stringContaining("Widen pnpm-workspace.yaml"),
		});
	});

	it("should let a discovery failure propagate", ({ expect }) => {
		expect.assertions(1);

		vi.spyOn(process, "cwd").mockReturnValue(ROOT);

		expect(() => {
			resolvePackages({ cli: {}, dependencies: makeDependencies(), workspace: undefined });
		}).toThrow("No workspace root");
	});
});
