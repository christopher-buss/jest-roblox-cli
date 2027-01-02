import { readTypeDocumentation } from "@isentinel/config-loader/scripts/read-type-documentation";
import { createMemoryFileSystem, type MemoryFileSystem } from "@isentinel/dev-vitest-utils";

import path from "node:path";
import ts from "typescript";
import { describe, it } from "vitest";

const BASE = [
	"/** Settings both shapes share. */",
	"export interface Shared {",
	"\t/**",
	"\t * Globs to skip.",
	"\t *",
	"\t * Joins the default list.",
	"\t */",
	"\tignore?: Array<string>;",
	"}",
	"",
	"/** Where tests run. */",
	'export type BackendName = "lute" | "studio";',
	"",
].join("\n");

const CONFIG = [
	'import type { BackendName, Shared } from "./base.ts";',
	"",
	"/** Root settings; see {@link Shared}. */",
	"export interface Config extends Shared {",
	"\t/** The backend. */",
	"\tbackend?: BackendName;",
	"\t/** Coverage limits. */",
	"\tlimits?: {",
	"\t\t/** Least line coverage. */",
	"\t\tlines?: number;",
	"\t};",
	"\tundocumented?: string;",
	"}",
	"",
].join("\n");

function isInside(root: string, file: string): boolean {
	const relative = path.relative(root, file);
	return (
		relative !== "" &&
		relative !== ".." &&
		!relative.startsWith(`..${path.sep}`) &&
		!path.isAbsolute(relative)
	);
}

function readMemoryDirectory(
	fileSystem: MemoryFileSystem["fileSystem"],
): ts.System["readDirectory"] {
	return (
		...[root, extensions, excludes, includes, depth]: Parameters<ts.System["readDirectory"]>
	) => {
		return fileSystem
			.globSync(includes === undefined ? "**/*" : [...includes], {
				cwd: root,
				exclude: excludes === undefined ? [] : [...excludes],
				withFileTypes: true,
			})
			.filter((entry) => entry.isFile())
			.map((entry) => path.resolve(root, entry.parentPath, entry.name))
			.filter((file) => {
				const relative = path.relative(root, file);
				return (
					(depth === undefined || relative.split(path.sep).length <= depth) &&
					(extensions === undefined ||
						extensions.some((extension) => file.endsWith(extension)))
				);
			});
	};
}

function compilerSystem({
	directory,
	fileSystem,
	options,
}: {
	directory: string;
	fileSystem: MemoryFileSystem["fileSystem"];
	options: ts.CompilerOptions;
}): ts.System {
	const libraryRoot = path.dirname(ts.getDefaultLibFilePath(options));
	return {
		...ts.sys,
		directoryExists: (name) => {
			return fileSystem.statSync(name, { throwIfNoEntry: false })?.isDirectory() === true;
		},
		fileExists: (name) => {
			return (
				fileSystem.statSync(name, { throwIfNoEntry: false })?.isFile() === true ||
				(isInside(libraryRoot, name) && ts.sys.fileExists(name))
			);
		},
		getCurrentDirectory: () => directory,
		getDirectories: (name) => {
			return fileSystem
				.readdirSync(name, { withFileTypes: true })
				.filter((entry) => entry.isDirectory())
				.map((entry) => entry.name);
		},
		readDirectory: readMemoryDirectory(fileSystem),
		readFile: (name) => {
			if (fileSystem.existsSync(name)) {
				return fileSystem.readFileSync(name, "utf8");
			}

			return isInside(libraryRoot, name) ? ts.sys.readFile(name) : undefined;
		},
		realpath: (name) => {
			return isInside(libraryRoot, name)
				? (ts.sys.realpath?.(name) ?? name)
				: fileSystem.realpathSync(name);
		},
	};
}

function readFixture(types: ReadonlyMap<string, string>): Map<string, string> {
	const directory = path.resolve("/project");
	const file = path.join(directory, "config.ts");
	const { fileSystem } = createMemoryFileSystem({
		[file]: CONFIG,
		[path.join(directory, "base.ts")]: BASE,
	});
	return readTypeDocumentation({ file, types }, (options) => {
		return ts.createIncrementalCompilerHost(
			options,
			compilerSystem({ directory, fileSystem, options }),
		);
	});
}

describe(readTypeDocumentation, () => {
	it("should read the JSDoc of a type and of each property, inherited ones too", ({ expect }) => {
		expect.assertions(1);

		const documentation = readFixture(new Map([["Config", "Config"]]));

		expect(Object.fromEntries(documentation)).toStrictEqual({
			"Config": "Root settings; see `Shared`.",
			"Config.backend": "The backend.",
			"Config.ignore": "Globs to skip.\n\nJoins the default list.",
			"Config.limits": "Coverage limits.",
		});
	});

	it("should read an imported type and the type of a property under the Luau name", ({
		expect,
	}) => {
		expect.assertions(1);

		const documentation = readFixture(
			new Map([
				["Backend", "BackendName"],
				["Limits", "Config.limits"],
			]),
		);

		expect(Object.fromEntries(documentation)).toStrictEqual({
			"Backend": "Where tests run.",
			"Limits": "Coverage limits.",
			"Limits.lines": "Least line coverage.",
		});
	});

	it("should refuse a type or property the file does not hold", ({ expect }) => {
		expect.assertions(2);

		expect(() => readFixture(new Map([["Gone", "Gone"]]))).toThrow("No type Gone in ");
		expect(() => readFixture(new Map([["Lost", "Config.lost"]]))).toThrow(
			"No property lost in Config.lost",
		);
	});
});
