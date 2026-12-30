import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import * as path from "node:path";
import process from "node:process";
import type { Except } from "type-fest";
import { assert, describe, it, vi } from "vitest";

import type { ChildProcessRunner } from "../../process/child-process.ts";
import type { PackageInfo } from "../packages/resolver.ts";
import { getAffectedPackages } from "./affected.ts";

const ROOT = path.resolve("/repo");

type NxResolveResult = "non-json" | "not-found" | "schema-violation" | { root: string };

function createRunner(): ChildProcessRunner {
	return fromAny({ execFileSync: vi.fn<ChildProcessRunner["execFileSync"]>() });
}

function packagePathFor(name: string): string {
	return `packages/${name.replace(/^@[^/]+\//, "")}`;
}

function seedRobloxWorkspace(names: Array<string>) {
	const entries = {
		[path.join(ROOT, "pnpm-workspace.yaml")]: "packages:\n  - packages/*\n",
	};
	for (const name of names) {
		const directory = packagePathFor(name);
		entries[path.join(ROOT, directory, "package.json")] = `{"name":${JSON.stringify(name)}}`;
		entries[path.join(ROOT, directory, "jest.config.ts")] = "export default {};";
	}

	return entries;
}

function turboItem(name: string, relativePath: string = packagePathFor(name)) {
	return { name, path: relativePath };
}

function packageInfoFor(name: string) {
	return { name, packageDirectory: path.join(ROOT, packagePathFor(name)) };
}

function mockNxResponses(
	childProcess: ChildProcessRunner,
	{
		affected,
		responsesByName,
	}: { affected: Array<string>; responsesByName: Record<string, NxResolveResult> },
): void {
	vi.mocked(childProcess.execFileSync).mockImplementation((...callArgs) => {
		const args = callArgs[1] ?? [];
		if (args[0] === "show" && args[1] === "projects") {
			return JSON.stringify(affected);
		}

		if (args[0] === "show" && args[1] === "project" && args[2] !== undefined) {
			const name = args[2];
			const entry = responsesByName[name];
			if (entry === undefined || entry === "not-found") {
				throw Object.assign(new Error("nx exit 1"), {
					stderr: `Cannot find project '${name}'`,
					stdout: "",
				});
			}

			if (entry === "schema-violation") {
				return JSON.stringify({ name, type: "library" });
			}

			if (entry === "non-json") {
				return "Welcome to nx!\nnot-json-at-all";
			}

			return JSON.stringify({ name, root: entry.root, type: "library" });
		}

		throw new Error(`unexpected nx args: ${args.join(" ")}`);
	});
}

function mockWindowsNxResponses(
	childProcess: ChildProcessRunner,
	{
		affected,
		project,
	}: { affected: Array<string>; project: { name: string; root: string; type: string } },
): void {
	vi.mocked(childProcess.execFileSync).mockImplementation((...callArgs) => {
		const args = callArgs[1] ?? [];
		const inner = typeof args[3] === "string" ? args[3] : "";
		if (inner.includes('"projects"')) {
			return JSON.stringify(affected);
		}

		if (inner.includes('"project"')) {
			return JSON.stringify(project);
		}

		throw new Error(`unexpected inner: ${inner}`);
	});
}

function affectedPackages(
	request: Except<Parameters<typeof getAffectedPackages>[0], "platform" | "workspaceRoot"> & {
		platform?: NodeJS.Platform;
	},
): Array<PackageInfo> {
	return getAffectedPackages({ platform: "linux", workspaceRoot: ROOT, ...request });
}

function windowsTurboArgs(ref: string): ReadonlyArray<string> | undefined {
	const childProcess = createRunner();
	const { fileSystem, volume } = createMemoryFileSystem();

	volume.fromJSON({ [path.join(ROOT, "turbo.json")]: "{}" });
	vi.mocked(childProcess.execFileSync).mockReturnValue(
		JSON.stringify({ packages: { items: [] } }),
	);

	affectedPackages({ childProcess, fileSystem, platform: "win32", ref });

	return vi.mocked(childProcess.execFileSync).mock.calls[0]![1];
}

function affectedFromTurbo(
	packageFiles: Record<string, string>,
	items: Array<ReturnType<typeof turboItem>>,
): ReturnType<typeof getAffectedPackages> {
	const childProcess = createRunner();
	const { fileSystem } = createMemoryFileSystem({
		...packageFiles,
		[path.join(ROOT, "pnpm-workspace.yaml")]: "packages:\n  - packages/*\n",
		[path.join(ROOT, "turbo.json")]: "{}",
	});

	vi.mocked(childProcess.execFileSync).mockReturnValue(JSON.stringify({ packages: { items } }));

	return affectedPackages({ childProcess, fileSystem, ref: "main" });
}

describe(getAffectedPackages, () => {
	it("should shell out to turbo when turbo.json is present and parse the package list", ({
		expect,
	}) => {
		expect.assertions(2);

		const childProcess = createRunner();
		const { fileSystem, volume } = createMemoryFileSystem();

		volume.fromJSON({
			[path.join(ROOT, "turbo.json")]: "{}",
			...seedRobloxWorkspace(["@org/foo", "@org/bar"]),
		});

		vi.mocked(childProcess.execFileSync).mockReturnValue(
			JSON.stringify({
				packages: {
					items: [turboItem("@org/foo"), turboItem("@org/bar")],
				},
			}),
		);

		expect(affectedPackages({ childProcess, fileSystem, ref: "main" })).toStrictEqual([
			packageInfoFor("@org/foo"),
			packageInfoFor("@org/bar"),
		]);
		expect(vi.mocked(childProcess.execFileSync)).toHaveBeenCalledWith(
			"turbo",
			["ls", "--filter=...[main]", "--output=json"],
			expect.objectContaining({ cwd: ROOT }),
		);
	});

	it("should throw with a descriptive error when turbo output does not match the expected schema", ({
		expect,
	}) => {
		expect.assertions(1);

		const childProcess = createRunner();
		const { fileSystem } = createMemoryFileSystem({ [path.join(ROOT, "turbo.json")]: "{}" });

		vi.mocked(childProcess.execFileSync).mockReturnValue(JSON.stringify({ unexpected: true }));

		expect(() => {
			return affectedPackages({ childProcess, fileSystem, ref: "main" });
		}).toThrow(/Unexpected turbo ls output/);
	});

	it("should throw with a descriptive error when turbo output is not valid JSON", ({
		expect,
	}) => {
		expect.assertions(2);

		const childProcess = createRunner();
		const { fileSystem } = createMemoryFileSystem({ [path.join(ROOT, "turbo.json")]: "{}" });

		vi.mocked(childProcess.execFileSync).mockReturnValue("warn: cache miss\nnot-json-at-all");

		let caught: unknown;
		try {
			affectedPackages({ childProcess, fileSystem, ref: "main" });
		} catch (err) {
			caught = err;
		}

		assert(caught instanceof Error);

		expect(caught.message).toBe(
			"turbo returned non-JSON output: warn: cache miss\nnot-json-at-all",
		);
		expect(caught.cause).toBeInstanceOf(SyntaxError);
	});

	it("should throw with a descriptive error when nx output does not match the expected schema", ({
		expect,
	}) => {
		expect.assertions(1);

		const childProcess = createRunner();
		const { fileSystem } = createMemoryFileSystem({ [path.join(ROOT, "nx.json")]: "{}" });

		vi.mocked(childProcess.execFileSync).mockReturnValue(JSON.stringify({ unexpected: true }));

		expect(() => {
			return affectedPackages({ childProcess, fileSystem, ref: "main" });
		}).toThrow(/Unexpected nx show projects output/);
	});

	it("should throw with a descriptive error when nx output is not valid JSON", ({ expect }) => {
		expect.assertions(2);

		const childProcess = createRunner();
		const { fileSystem } = createMemoryFileSystem({ [path.join(ROOT, "nx.json")]: "{}" });
		const invalidOutput = `not-json-${"x".repeat(250)}`;

		vi.mocked(childProcess.execFileSync).mockReturnValue(invalidOutput);

		let caught: unknown;
		try {
			affectedPackages({ childProcess, fileSystem, ref: "main" });
		} catch (err) {
			caught = err;
		}

		assert(caught instanceof Error);

		expect(caught.message).toBe(`nx returned non-JSON output: ${invalidOutput.slice(0, 200)}`);
		expect(caught.cause).toBeInstanceOf(SyntaxError);
	});

	it("should tolerate unknown top-level fields in turbo output (e.g. packageManager)", ({
		expect,
	}) => {
		expect.assertions(1);

		const childProcess = createRunner();
		const { fileSystem } = createMemoryFileSystem({
			[path.join(ROOT, "turbo.json")]: "{}",
			...seedRobloxWorkspace(["@org/foo"]),
		});

		vi.mocked(childProcess.execFileSync).mockReturnValue(
			JSON.stringify({
				packageManager: "pnpm@10.0.0",
				packages: { items: [turboItem("@org/foo")] },
			}),
		);

		expect(affectedPackages({ childProcess, fileSystem, ref: "main" })).toStrictEqual([
			packageInfoFor("@org/foo"),
		]);
	});

	it("should throw a friendly error when turbo is not on PATH", ({ expect }) => {
		expect.assertions(1);

		const childProcess = createRunner();
		const { fileSystem } = createMemoryFileSystem({ [path.join(ROOT, "turbo.json")]: "{}" });

		const enoent = Object.assign(new Error("spawn turbo ENOENT"), { code: "ENOENT" });
		vi.mocked(childProcess.execFileSync).mockThrow(enoent);

		expect(() => {
			return affectedPackages({ childProcess, fileSystem, ref: "main" });
		}).toThrow(/turbo was not found on PATH/);
	});

	it("should include stderr content in the error when turbo exits non-zero", ({ expect }) => {
		expect.assertions(1);

		const childProcess = createRunner();
		const { fileSystem } = createMemoryFileSystem({ [path.join(ROOT, "turbo.json")]: "{}" });

		const stderrError = Object.assign(new Error("turbo exited with code 1"), {
			code: "EPERM",
			stderr: "  invalid filter syntax\n",
		});
		vi.mocked(childProcess.execFileSync).mockThrow(stderrError);

		expect(() => {
			return affectedPackages({ childProcess, fileSystem, ref: "main" });
		}).toThrowWithMessage(Error, "turbo failed: invalid filter syntax");
	});

	it("should fall back to stdout content when nx writes its diagnostic to stdout", ({
		expect,
	}) => {
		expect.assertions(1);

		const childProcess = createRunner();
		const { fileSystem } = createMemoryFileSystem({ [path.join(ROOT, "nx.json")]: "{}" });

		const stdoutError = Object.assign(new Error("nx exited with code 1"), {
			stderr: "",
			stdout: 'NX  Command failed: git diff --name-only "main" "HEAD"\nfatal: ambiguous argument \'main\': unknown revision',
		});
		vi.mocked(childProcess.execFileSync).mockThrow(stdoutError);

		expect(() => {
			return affectedPackages({ childProcess, fileSystem, ref: "main" });
		}).toThrow(/nx failed: NX {2}Command failed.*ambiguous argument 'main'/s);
	});

	it("should fall back to a generic failure message when turbo stderr is not a string", ({
		expect,
	}) => {
		expect.assertions(1);

		const childProcess = createRunner();
		const { fileSystem } = createMemoryFileSystem({ [path.join(ROOT, "turbo.json")]: "{}" });

		const numericStderr = Object.assign(new Error("turbo exited with code 1"), {
			stderr: 12_345,
		});
		vi.mocked(childProcess.execFileSync).mockThrow(numericStderr);

		expect(() => {
			return affectedPackages({ childProcess, fileSystem, ref: "main" });
		}).toThrowWithMessage(Error, "turbo failed");
	});

	it("should fall back to a generic failure message when turbo error has no stderr", ({
		expect,
	}) => {
		expect.assertions(2);

		const childProcess = createRunner();
		const { fileSystem } = createMemoryFileSystem({ [path.join(ROOT, "turbo.json")]: "{}" });

		const bareError = new Error("turbo exited with code 1");
		vi.mocked(childProcess.execFileSync).mockThrow(bareError);

		let caught: unknown;
		try {
			affectedPackages({ childProcess, fileSystem, ref: "main" });
		} catch (err) {
			caught = err;
		}

		assert(caught instanceof Error);

		expect(caught.message).toBe("turbo failed");
		expect(caught.cause).toBe(bareError);
	});

	it.for<[string, string]>([
		["main; calc.exe", "command separator"],
		["main & echo pwned", "ampersand"],
		["main | wget evil", "pipe"],
		["main > /etc/passwd", "redirect"],
		["main\nrm -rf /", "newline"],
		["main`whoami`", "backtick"],
		["$(whoami)", "command substitution"],
		["--help", "leading dash"],
	])("should reject ref %j (%s) before invoking the shell", ([ref], { expect }) => {
		expect.assertions(2);

		const childProcess = createRunner();
		const { fileSystem } = createMemoryFileSystem({ [path.join(ROOT, "turbo.json")]: "{}" });

		expect(() => affectedPackages({ childProcess, fileSystem, ref })).toThrowWithMessage(
			Error,
			`Invalid --affected-since ref ${JSON.stringify(ref)}. Allowed: letters, digits, _ . / ~ ^ -.`,
		);
		expect(vi.mocked(childProcess.execFileSync)).not.toHaveBeenCalled();
	});

	it.for(["main", "HEAD", "HEAD~1", "HEAD^", "v1.2.3", "release/2026-05", "abc123def"])(
		"should accept valid git ref %j",
		(ref, { expect }) => {
			expect.assertions(1);

			const childProcess = createRunner();
			const { fileSystem } = createMemoryFileSystem({
				[path.join(ROOT, "turbo.json")]: "{}",
			});

			vi.mocked(childProcess.execFileSync).mockReturnValue(
				JSON.stringify({ packages: { items: [] } }),
			);

			expect(() => affectedPackages({ childProcess, fileSystem, ref })).not.toThrow();
		},
	);

	it("should throw a clear error directing users to --packages when neither tool is detected", ({
		expect,
	}) => {
		expect.assertions(1);

		const childProcess = createRunner();
		const { fileSystem } = createMemoryFileSystem({
			[path.join(ROOT, "pnpm-workspace.yaml")]: "packages:\n",
		});

		expect(() => {
			return affectedPackages({ childProcess, fileSystem, ref: "main" });
		}).toThrow(/--affected-since requires turbo or nx.*--packages/s);
	});

	it("should invoke cmd.exe directly with verbatim args on Windows (no shell:true to avoid DEP0190)", ({
		expect,
	}) => {
		expect.assertions(5);

		const childProcess = createRunner();
		const { fileSystem, volume } = createMemoryFileSystem();

		volume.fromJSON({
			[path.join(ROOT, "turbo.json")]: "{}",
			...seedRobloxWorkspace(["@org/foo"]),
		});
		vi.mocked(childProcess.execFileSync).mockReturnValue(
			JSON.stringify({ packages: { items: [turboItem("@org/foo")] } }),
		);

		affectedPackages({ childProcess, fileSystem, platform: "win32", ref: "main" });

		const binDirectory = path.join(ROOT, "node_modules", ".bin");
		const [file, args, options] = vi.mocked(childProcess.execFileSync).mock.calls[0]!;

		expect(file).toBe("cmd.exe");
		expect(args).toStrictEqual([
			"/d",
			"/s",
			"/c",
			'"turbo "ls" "--filter=...[main]" "--output=json""',
		]);
		expect(options).toMatchObject({ cwd: ROOT, shell: false, windowsHide: true });
		expect(options).toHaveProperty("windowsVerbatimArguments", true);
		expect(options!.env!["PATH"]).toBe(`${binDirectory};${process.env["PATH"]}`);
	});

	it("should leave the command unquoted on Windows so npm-cli shim %~dp0 resolves correctly", ({
		expect,
	}) => {
		expect.assertions(1);

		const args = windowsTurboArgs("main");

		expect(args![3]).toStartWith('"turbo "');
	});

	it("should preserve cmd metacharacters like ^ inside double-quoted args on Windows", ({
		expect,
	}) => {
		expect.assertions(1);

		const args = windowsTurboArgs("HEAD^");

		expect(args![3]).toContain('"--filter=...[HEAD^]"');
	});

	it.for(["linux", "darwin"] as const)(
		"should resolve nx from node_modules/.bin without a shell on %s",
		(platform, { expect }) => {
			expect.assertions(1);

			const childProcess = createRunner();
			const { fileSystem, volume } = createMemoryFileSystem();

			const shimPath = path.join(ROOT, "node_modules", ".bin", "nx");
			volume.fromJSON({
				[path.join(ROOT, "nx.json")]: "{}",
				[shimPath]: "#!/usr/bin/env node\n",
				...seedRobloxWorkspace(["proj-a"]),
			});
			mockNxResponses(childProcess, {
				affected: ["proj-a"],
				responsesByName: { "proj-a": { root: packagePathFor("proj-a") } },
			});

			affectedPackages({ childProcess, fileSystem, platform, ref: "develop" });

			expect(vi.mocked(childProcess.execFileSync)).toHaveBeenCalledWith(
				shimPath,
				["show", "projects", "--affected", "--base=develop", "--json"],
				expect.objectContaining({ cwd: ROOT, shell: false, windowsHide: true }),
			);
		},
	);

	it.for(["linux", "darwin"] as const)(
		"should fall back to the bare command on %s when no local shim is present",
		(platform, { expect }) => {
			expect.assertions(1);

			const childProcess = createRunner();
			const { fileSystem, volume } = createMemoryFileSystem();

			volume.fromJSON({
				[path.join(ROOT, "nx.json")]: "{}",
				...seedRobloxWorkspace(["proj-a"]),
			});
			mockNxResponses(childProcess, {
				affected: ["proj-a"],
				responsesByName: { "proj-a": { root: packagePathFor("proj-a") } },
			});

			affectedPackages({ childProcess, fileSystem, platform, ref: "develop" });

			expect(vi.mocked(childProcess.execFileSync)).toHaveBeenCalledWith(
				"nx",
				expect.any(Array),
				expect.objectContaining({ cwd: ROOT, shell: false }),
			);
		},
	);

	it("should shell out to nx when nx.json is present and parse the project list", ({
		expect,
	}) => {
		expect.assertions(4);

		const childProcess = createRunner();
		const { fileSystem, volume } = createMemoryFileSystem();

		volume.fromJSON({
			[path.join(ROOT, "nx.json")]: "{}",
			...seedRobloxWorkspace(["proj-a", "proj-b"]),
		});
		mockNxResponses(childProcess, {
			affected: ["proj-a", "proj-b"],
			responsesByName: {
				"proj-a": { root: packagePathFor("proj-a") },
				"proj-b": { root: packagePathFor("proj-b") },
			},
		});

		expect(affectedPackages({ childProcess, fileSystem, ref: "develop" })).toStrictEqual([
			packageInfoFor("proj-a"),
			packageInfoFor("proj-b"),
		]);
		expect(vi.mocked(childProcess.execFileSync)).toHaveBeenCalledWith(
			"nx",
			["show", "projects", "--affected", "--base=develop", "--json"],
			expect.objectContaining({ cwd: ROOT }),
		);
		expect(vi.mocked(childProcess.execFileSync)).toHaveBeenCalledWith(
			"nx",
			["show", "project", "proj-a", "--json"],
			expect.objectContaining({ cwd: ROOT }),
		);
		expect(vi.mocked(childProcess.execFileSync)).toHaveBeenCalledWith(
			"nx",
			["show", "project", "proj-b", "--json"],
			expect.objectContaining({ cwd: ROOT }),
		);
	});

	it("should return an empty list when every affected package lacks a jest.config.*", ({
		expect,
	}) => {
		expect.assertions(1);

		expect(
			affectedFromTurbo(
				{
					[path.join(ROOT, "packages/bar/package.json")]: '{"name":"@org/bar"}',
					[path.join(ROOT, "packages/foo/package.json")]: '{"name":"@org/foo"}',
				},
				[turboItem("@org/foo"), turboItem("@org/bar")],
			),
		).toStrictEqual([]);
	});

	it("should silently drop turbo entries that live outside our known workspace globs", ({
		expect,
	}) => {
		expect.assertions(1);

		const childProcess = createRunner();
		const { fileSystem } = createMemoryFileSystem({
			[path.join(ROOT, "apps/plain-node-lib/package.json")]: '{"name":"orphan-pkg"}',
			[path.join(ROOT, "turbo.json")]: "{}",
			...seedRobloxWorkspace(["@org/foo"]),
		});

		vi.mocked(childProcess.execFileSync).mockReturnValue(
			JSON.stringify({
				packages: {
					items: [turboItem("@org/foo"), turboItem("orphan-pkg", "apps/plain-node-lib")],
				},
			}),
		);

		expect(affectedPackages({ childProcess, fileSystem, ref: "main" })).toStrictEqual([
			packageInfoFor("@org/foo"),
		]);
	});

	it("should resolve the nx project to its package.json name when the two diverge", ({
		expect,
	}) => {
		expect.assertions(1);

		const childProcess = createRunner();
		const { fileSystem, volume } = createMemoryFileSystem();

		volume.fromJSON({
			[path.join(ROOT, "apps/foo/jest.config.ts")]: "export default {};",
			[path.join(ROOT, "apps/foo/package.json")]: '{"name":"@org/foo"}',
			[path.join(ROOT, "nx.json")]: "{}",
		});
		mockNxResponses(childProcess, {
			affected: ["foo"],
			responsesByName: { foo: { root: "apps/foo" } },
		});

		expect(affectedPackages({ childProcess, fileSystem, ref: "develop" })).toStrictEqual([
			{ name: "@org/foo", packageDirectory: path.join(ROOT, "apps/foo") },
		]);
	});

	it("should fall back to the nx project name when the root has no package.json", ({
		expect,
	}) => {
		expect.assertions(1);

		const childProcess = createRunner();
		const { fileSystem, volume } = createMemoryFileSystem();

		volume.fromJSON({
			[path.join(ROOT, "apps/foo/jest.config.ts")]: "export default {};",
			[path.join(ROOT, "nx.json")]: "{}",
		});
		mockNxResponses(childProcess, {
			affected: ["foo"],
			responsesByName: { foo: { root: "apps/foo" } },
		});

		expect(affectedPackages({ childProcess, fileSystem, ref: "develop" })).toStrictEqual([
			{ name: "foo", packageDirectory: path.join(ROOT, "apps/foo") },
		]);
	});

	it("should drop nx projects whose root has no jest.config.*", ({ expect }) => {
		expect.assertions(1);

		const childProcess = createRunner();
		const { fileSystem, volume } = createMemoryFileSystem();

		volume.fromJSON({
			[path.join(ROOT, "apps/plain/package.json")]: '{"name":"plain"}',
			[path.join(ROOT, "nx.json")]: "{}",
		});
		mockNxResponses(childProcess, {
			affected: ["plain"],
			responsesByName: { plain: { root: "apps/plain" } },
		});

		expect(affectedPackages({ childProcess, fileSystem, ref: "develop" })).toStrictEqual([]);
	});

	it("should throw when 'nx show project' output is missing root, mentioning the project name", ({
		expect,
	}) => {
		expect.assertions(2);

		const childProcess = createRunner();
		const { fileSystem, volume } = createMemoryFileSystem();

		volume.fromJSON({ [path.join(ROOT, "nx.json")]: "{}" });
		mockNxResponses(childProcess, {
			affected: ["foo"],
			responsesByName: { foo: "schema-violation" },
		});

		function act(): Array<PackageInfo> {
			return affectedPackages({ childProcess, fileSystem, ref: "develop" });
		}

		expect(act).toThrow(/nx show project "foo"/);
		expect(act).toThrow(/root/);
	});

	it("should surface the project name when 'nx show project' fails", ({ expect }) => {
		expect.assertions(1);

		const childProcess = createRunner();
		const { fileSystem, volume } = createMemoryFileSystem();

		volume.fromJSON({ [path.join(ROOT, "nx.json")]: "{}" });
		mockNxResponses(childProcess, {
			affected: ["ghost"],
			responsesByName: { ghost: "not-found" },
		});

		expect(() => {
			return affectedPackages({ childProcess, fileSystem, ref: "develop" });
		}).toThrow(/nx show project "ghost"/);
	});

	it("should surface the project name when 'nx show project' returns non-JSON", ({ expect }) => {
		expect.assertions(3);

		const childProcess = createRunner();
		const { fileSystem, volume } = createMemoryFileSystem();

		volume.fromJSON({ [path.join(ROOT, "nx.json")]: "{}" });
		mockNxResponses(childProcess, {
			affected: ["weird"],
			responsesByName: { weird: "non-json" },
		});

		let caught: unknown;
		try {
			affectedPackages({ childProcess, fileSystem, ref: "develop" });
		} catch (err) {
			caught = err;
		}

		assert(caught instanceof Error);

		expect(caught.message).toBe(
			'nx show project "weird": nx returned non-JSON output: Welcome to nx!\nnot-json-at-all',
		);

		expect(caught.cause).toBeInstanceOf(Error);

		assert(caught.cause instanceof Error);

		expect(caught.cause.cause).toBeInstanceOf(SyntaxError);
	});

	it("should route per-project 'nx show project' calls through cmd.exe on Windows", ({
		expect,
	}) => {
		expect.assertions(3);

		const childProcess = createRunner();
		const { fileSystem, volume } = createMemoryFileSystem();

		volume.fromJSON({
			[path.join(ROOT, "apps/foo/jest.config.ts")]: "export default {};",
			[path.join(ROOT, "nx.json")]: "{}",
		});
		mockWindowsNxResponses(childProcess, {
			affected: ["foo"],
			project: {
				name: "foo",
				root: "apps/foo",
				type: "library",
			},
		});

		affectedPackages({ childProcess, fileSystem, platform: "win32", ref: "develop" });

		const { calls } = vi.mocked(childProcess.execFileSync).mock;

		expect(calls).toHaveLength(2);

		const [perProjectFile, perProjectArgs] = calls[1]!;

		expect(perProjectFile).toBe("cmd.exe");
		expect(perProjectArgs![3]).toBe('"nx "show" "project" "foo" "--json""');
	});

	it("should silently drop turbo items whose path no longer exists on disk", ({ expect }) => {
		expect.assertions(1);

		const childProcess = createRunner();
		const { fileSystem } = createMemoryFileSystem({
			[path.join(ROOT, "turbo.json")]: "{}",
			...seedRobloxWorkspace(["@org/foo"]),
		});

		vi.mocked(childProcess.execFileSync).mockReturnValue(
			JSON.stringify({
				packages: {
					items: [turboItem("@org/foo"), turboItem("ghost", "packages/ghost")],
				},
			}),
		);

		expect(affectedPackages({ childProcess, fileSystem, ref: "main" })).toStrictEqual([
			packageInfoFor("@org/foo"),
		]);
	});

	it("should short-circuit empty nx output without firing any 'nx show project' calls", ({
		expect,
	}) => {
		expect.assertions(2);

		const childProcess = createRunner();
		const { fileSystem } = createMemoryFileSystem({ [path.join(ROOT, "nx.json")]: "{}" });

		vi.mocked(childProcess.execFileSync).mockReturnValue(JSON.stringify([]));

		expect(affectedPackages({ childProcess, fileSystem, ref: "develop" })).toStrictEqual([]);
		expect(vi.mocked(childProcess.execFileSync)).toHaveBeenCalledExactlyOnceWith(
			expect.any(String),
			expect.any(Array),
			expect.objectContaining({ cwd: ROOT }),
		);
	});

	it("should accept any jest.config.<ext> as the marker", ({ expect }) => {
		expect.assertions(1);

		expect(
			affectedFromTurbo(
				{
					[path.join(ROOT, "packages/foo/jest.config.luau")]: "return {}",
					[path.join(ROOT, "packages/foo/package.json")]: '{"name":"@org/foo"}',
				},
				[turboItem("@org/foo")],
			),
		).toStrictEqual([packageInfoFor("@org/foo")]);
	});

	it("should require the whole filename to be jest.config.<ext>", ({ expect }) => {
		expect.assertions(1);

		expect(
			affectedFromTurbo(
				{
					[path.join(ROOT, "packages/foo/jest.config.ts.backup")]: "export default {};",
					[path.join(ROOT, "packages/foo/not-jest.config.ts")]: "export default {};",
					[path.join(ROOT, "packages/foo/package.json")]: '{"name":"@org/foo"}',
				},
				[turboItem("@org/foo")],
			),
		).toStrictEqual([]);
	});

	it("should drop affected packages that lack a jest.config.* marker", ({ expect }) => {
		expect.assertions(1);

		expect(
			affectedFromTurbo(
				{
					[path.join(ROOT, "packages/bar/package.json")]: '{"name":"@org/bar"}',
					[path.join(ROOT, "packages/foo/jest.config.ts")]: "export default {};",
					[path.join(ROOT, "packages/foo/package.json")]: '{"name":"@org/foo"}',
				},
				[turboItem("@org/foo"), turboItem("@org/bar")],
			),
		).toStrictEqual([packageInfoFor("@org/foo")]);
	});
});
