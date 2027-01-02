import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import type { RojoTreeNode } from "@isentinel/rojo-utils";

import * as path from "node:path";
import { describe, it } from "vitest";

import { rewriteMounts } from "./mount-rewrite.ts";

const REPO = path.resolve("/repo");
const SHADOW = path.join(REPO, "shadow");
const COPY = path.join(SHADOW, "jest-circus-copy");

function repository(relative: string): string {
	return path.join(REPO, relative);
}

function posix(file: string): string {
	return file.replaceAll("\\", "/");
}

function rewrite({
	files,
	root,
	tree,
}: {
	files: Record<string, string>;
	root: string;
	tree: RojoTreeNode;
}) {
	const memory = createMemoryFileSystem(
		Object.fromEntries(Object.entries(files).map(([file, text]) => [repository(file), text])),
	);
	rewriteMounts(tree, {
		fileSystem: memory.fileSystem,
		packageCopies: new Map([[repository(root), COPY]]),
		projectDirectory: REPO,
		shadowDirectory: SHADOW,
	});
	return memory;
}

describe(rewriteMounts, () => {
	it("should point a mount inside a package at the same folder of its copy", ({ expect }) => {
		expect.assertions(1);

		const tree = { Circus: { $path: "jest-circus/src" } };
		rewrite({ files: { "jest-circus/src/init.lua": "" }, root: "jest-circus", tree });

		expect(tree).toStrictEqual({ Circus: { $path: posix(path.join(COPY, "src")) } });
	});

	it("should spell out each folder from a mount down to the package", ({ expect }) => {
		expect.assertions(3);

		const tree = { Packages: { $path: "Packages", Kept: { $path: "kept" } } };
		const memory = rewrite({
			files: {
				"Packages/_Index/scope_jest-circus@1/jest-circus/src/init.lua": "",
				"Packages/_Index/scope_other@1/other/init.lua": "",
				"Packages/Kept/init.lua": "",
				"Packages/Link.lua": "return 1",
			},
			root: "Packages/_Index/scope_jest-circus@1/jest-circus",
			tree,
		});
		const spine = path.join(SHADOW, ".spine");
		const { Packages } = tree;

		expect(Packages).toMatchObject({
			_Index: {
				"scope_jest-circus@1": { "jest-circus": { $path: posix(COPY) } },
				"scope_other@1": { $path: posix(repository("Packages/_Index/scope_other@1")) },
			},
			Kept: { $path: "kept" },
		});
		expect(Packages.$path.startsWith(posix(spine))).toBe(true);
		expect(memory.volume.readFileSync(path.join(Packages.$path, "Link.lua"), "utf-8")).toBe(
			"return 1",
		);
	});

	it("should leave a mount that holds no package", ({ expect }) => {
		expect.assertions(1);

		const tree = { Model: { $path: "model.rbxm" }, Source: { $path: "src" } };
		rewrite({ files: { "model.rbxm": "", "src/init.lua": "" }, root: "jest-circus", tree });

		expect(tree).toStrictEqual({ Model: { $path: "model.rbxm" }, Source: { $path: "src" } });
	});

	it("should spell out the folders down to each of several packages", ({ expect }) => {
		expect.assertions(1);

		const memory = createMemoryFileSystem({
			[repository("lib/a/jest-circus/init.lua")]: "",
			[repository("lib/b/expect/init.lua")]: "",
		});
		const tree = { Lib: { $path: "lib" } };
		rewriteMounts(tree, {
			fileSystem: memory.fileSystem,
			packageCopies: new Map([
				[repository("lib/a/jest-circus"), COPY],
				[repository("lib/b/expect"), path.join(SHADOW, "expect-copy")],
			]),
			projectDirectory: REPO,
			shadowDirectory: SHADOW,
		});

		const library: RojoTreeNode = tree.Lib;

		expect(library).toMatchObject({
			a: { "jest-circus": { $path: posix(COPY) } },
			b: { expect: { $path: posix(path.join(SHADOW, "expect-copy")) } },
		});
	});

	it("should copy the loose files again only when one changes", ({ expect }) => {
		expect.assertions(3);

		const memory = createMemoryFileSystem({
			[repository("Packages/jest-circus/init.lua")]: "",
			[repository("Packages/Link.lua")]: "return 1",
			[repository("Packages/other/init.lua")]: "",
		});
		function spine(): string {
			const tree = { Packages: { $path: "Packages" } };
			rewriteMounts(tree, {
				fileSystem: memory.fileSystem,
				packageCopies: new Map([[repository("Packages/jest-circus"), COPY]]),
				projectDirectory: REPO,
				shadowDirectory: SHADOW,
			});
			return tree.Packages.$path;
		}

		const first = spine();
		memory.volume.writeFileSync(repository("Packages/other/init.lua"), "changed");

		expect(spine()).toBe(first);

		memory.volume.writeFileSync(repository("Packages/Link.lua"), "return 22");
		const changed = spine();

		expect(changed).not.toBe(first);
		expect(memory.volume.readFileSync(path.join(changed, "Link.lua"), "utf-8")).toBe(
			"return 22",
		);
	});
});
