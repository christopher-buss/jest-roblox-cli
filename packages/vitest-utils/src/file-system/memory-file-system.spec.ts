import { Buffer } from "node:buffer";
import path from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { describe, it, vi } from "vitest";

import { describeFileSystemContract } from "#test/helpers/contract/file-system.ts";
import { createMemoryFileSystem } from "./memory-file-system.ts";

describe(createMemoryFileSystem, () => {
	it("should serve the seed files through the file system", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem({ "/root/a.txt": "alpha" });

		expect(fileSystem.readFileSync("/root/a.txt", "utf8")).toBe("alpha");
	});

	it("should share one volume between the file system and the volume handle", ({ expect }) => {
		expect.assertions(2);

		const { fileSystem, volume } = createMemoryFileSystem();
		volume.mkdirSync("/root", { recursive: true });
		volume.writeFileSync("/root/b.txt", "beta");
		fileSystem.writeFileSync("/root/a.txt", "alpha");

		expect(fileSystem.readFileSync("/root/b.txt", "utf8")).toBe("beta");
		expect(volume.readFileSync("/root/a.txt", "utf8")).toBe("alpha");
	});

	it("should return text for encoded reads and bytes for unencoded reads", async ({ expect }) => {
		expect.assertions(4);

		const { fileSystem } = createMemoryFileSystem({ "/root/.keep": "" });
		fileSystem.writeFileSync("/root/sync.txt", "café", "latin1");
		await fileSystem.promises.writeFile("/root/async.txt", "café", "latin1");
		const bytes = Buffer.from([99, 97, 102, 233]);

		expect(fileSystem.readFileSync("/root/async.txt", { encoding: "latin1" })).toBe("café");
		expect(fileSystem.readFileSync("/root/async.txt")).toStrictEqual(bytes);
		await expect(fileSystem.promises.readFile("/root/sync.txt", "latin1")).resolves.toBe(
			"café",
		);
		await expect(fileSystem.promises.readFile("/root/sync.txt")).resolves.toStrictEqual(bytes);
	});

	it("should list names and entries with file and directory metadata", async ({ expect }) => {
		expect.assertions(4);

		const { fileSystem } = createMemoryFileSystem({
			"/root/a.txt": "alpha",
			"/root/dir/b": "",
		});
		const modified = new Date("2026-01-05T12:30:00Z");
		fileSystem.utimesSync("/root/a.txt", modified, modified);

		expect(fileSystem.readdirSync("/root")).toStrictEqual(["a.txt", "dir"]);

		const files = fileSystem.readdirSync("/root", { withFileTypes: true });

		expect(files.filter((entry) => entry.isFile()).map((entry) => entry.name)).toStrictEqual([
			"a.txt",
		]);

		const entries = await fileSystem.promises.readdir("/root", { withFileTypes: true });

		expect(
			entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name),
		).toStrictEqual(["dir"]);

		const stats = await fileSystem.promises.stat("/root/a.txt");

		expect({
			directory: stats.isDirectory(),
			mtimeMs: stats.mtimeMs,
			size: stats.size,
		}).toStrictEqual({
			directory: false,
			mtimeMs: modified.getTime(),
			size: 5,
		});
	});

	it("should return buffer names for encoded directory entries", async ({ expect }) => {
		expect.assertions(2);

		const { fileSystem } = createMemoryFileSystem({ "/root/a.txt": "alpha" });
		const entriesSync = fileSystem.readdirSync("/root", {
			encoding: "buffer",
			withFileTypes: true,
		});

		expect(entriesSync[0]!.name).toStrictEqual(Buffer.from("a.txt"));

		const entries = await fileSystem.promises.readdir("/root", {
			encoding: "buffer",
			withFileTypes: true,
		});

		expect(entries[0]!.name).toStrictEqual(Buffer.from("a.txt"));
	});

	it("should resolve links and create temporary directories on the same volume", async ({
		expect,
	}) => {
		expect.assertions(6);

		const { fileSystem } = createMemoryFileSystem({ "/root/a.txt": "alpha" });
		fileSystem.symlinkSync("/root/a.txt", "/root/link");
		const directory = fileSystem.mkdtempSync("/root/temp-");
		const bufferDirectory = fileSystem.mkdtempSync("/root/buffer-", "buffer");

		expect(fileSystem.realpathSync("/root/link")).toBe("/root/a.txt");
		expect(fileSystem.realpathSync.native("/root/link")).toBe("/root/a.txt");
		await expect(fileSystem.promises.realpath("/root/link")).resolves.toBe("/root/a.txt");
		expect(fileSystem.statSync(directory).isDirectory()).toBeTrue();
		expect(Buffer.isBuffer(bufferDirectory)).toBeTrue();
		expect(fileSystem.statSync(bufferDirectory).isDirectory()).toBeTrue();
	});

	it("should honor Node stat options", ({ expect }) => {
		expect.assertions(4);

		const { fileSystem } = createMemoryFileSystem({ "/root/a.txt": "alpha" });

		expect(fileSystem.statSync("/root/a.txt").size).toBe(5);
		expect(fileSystem.statSync("/root/a.txt", { bigint: true }).size).toBe(5n);
		expect(fileSystem.statSync("/root/missing", { throwIfNoEntry: false })).toBeUndefined();
		expect(() => fileSystem.statSync("/root/missing", { throwIfNoEntry: true })).toThrow();
	});

	it("should hide only a missing entry from a stat that does not throw", ({ expect }) => {
		expect.assertions(3);

		vi.spyOn(process, "platform", "get").mockReturnValue("linux");
		const { fileSystem } = createMemoryFileSystem({ "/root/a.txt": "alpha" });
		fileSystem.symlinkSync("/root/loop", "/root/loop");

		expect(fileSystem.statSync("/root/a.txt/b", { throwIfNoEntry: false })).toBeUndefined();
		expect(() => fileSystem.statSync("/root/a.txt/b")).toThrow(
			expect.objectContaining({ code: "ENOTDIR" }),
		);
		expect(() => fileSystem.statSync("/root/loop", { throwIfNoEntry: false })).toThrow(
			expect.objectContaining({ code: "ELOOP" }),
		);
	});

	it("should report metadata or an error through the stat callback", async ({ expect }) => {
		expect.assertions(2);

		const { fileSystem } = createMemoryFileSystem({ "/root/a.txt": "alpha" });
		const modified = new Date("2026-01-05T12:30:00Z");
		fileSystem.utimesSync("/root/a.txt", modified, modified);
		const stat = promisify(fileSystem.stat);

		await expect(stat("/root/a.txt")).resolves.toHaveProperty("mtime", modified);
		await expect(stat("/root/missing")).rejects.toMatchObject({ code: "ENOENT" });
	});

	it("should use the given directory for seed paths and the process directory for reads", ({
		expect,
	}) => {
		expect.assertions(2);

		const cwd = path.resolve("/project");
		const { fileSystem } = createMemoryFileSystem(
			{ "c.txt": "gamma", [path.resolve("c.txt")]: "epsilon" },
			cwd,
		);

		expect(fileSystem.readFileSync(path.join(cwd, "c.txt"), "utf8")).toBe("gamma");
		expect(fileSystem.readFileSync("c.txt", "utf8")).toBe("epsilon");
	});

	it("should resolve relative seed paths against the process directory by default", ({
		expect,
	}) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem({ "d.txt": "delta" });

		expect(fileSystem.existsSync(path.resolve("d.txt"))).toBeTrue();
	});
});

describeFileSystemContract("memfs", {
	create: () => {
		const { fileSystem } = createMemoryFileSystem({ "/contract/.keep": "" });
		fileSystem.unlinkSync("/contract/.keep");
		return { caseSensitive: true, fileSystem, paths: path.posix, root: "/contract" };
	},
	knownGaps: [
		"should name the full path when mkdir misses a parent",
		"should refuse to move a directory into itself",
		"should refuse to rename a directory over a non-empty directory",
		"should refuse to rename a file over a directory",
	],
});
