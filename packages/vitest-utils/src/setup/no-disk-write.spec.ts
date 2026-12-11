import process from "node:process";
import { describe, it } from "vitest";
import { VitestSnapshotEnvironment } from "vitest/runtime";

import { write as istanbulWrite } from "#test/fixtures/@vitest/coverage-istanbul/dist/writer.mjs";
import { write as v8Write } from "#test/fixtures/@vitest/coverage-v8/dist/writer.mjs";
import { blockDiskWrites } from "./no-disk-write.ts";

const fs = process.getBuiltinModule("node:fs");
const { constants, promises: fsp } = fs;

const MESSAGE = "Tests in this project may not write the real disk";
const GUIDANCE = "Load fixtures into memfs or move the test to test/contract/.";
const MISSING = "/halcyon-no-disk-write-missing/file.txt";

interface WriterCase {
	readonly name: string;
	readonly callback: () => void;
	readonly promise: () => Promise<void>;
	readonly sync: () => void;
}

const CASES: ReadonlyArray<WriterCase> = [
	{
		name: "appendFile",
		callback: () => {
			fs.appendFile(MISSING, "", noop);
		},
		promise: async () => fsp.appendFile(MISSING, ""),
		sync: () => {
			fs.appendFileSync(MISSING, "");
		},
	},
	{
		name: "chmod",
		callback: () => {
			fs.chmod(MISSING, 0, noop);
		},
		promise: async () => fsp.chmod(MISSING, 0),
		sync: () => {
			fs.chmodSync(MISSING, 0);
		},
	},
	{
		name: "chown",
		callback: () => {
			fs.chown(MISSING, 0, 0, noop);
		},
		promise: async () => fsp.chown(MISSING, 0, 0),
		sync: () => {
			fs.chownSync(MISSING, 0, 0);
		},
	},
	{
		name: "copyFile",
		callback: () => {
			fs.copyFile(MISSING, MISSING, noop);
		},
		promise: async () => fsp.copyFile(MISSING, MISSING),
		sync: () => {
			fs.copyFileSync(MISSING, MISSING);
		},
	},
	{
		name: "cp",
		callback: () => {
			fs.cp(MISSING, MISSING, noop);
		},
		promise: async () => fsp.cp(MISSING, MISSING),
		sync: () => {
			fs.cpSync(MISSING, MISSING);
		},
	},
	{
		name: "lchown",
		callback: () => {
			fs.lchown(MISSING, 0, 0, noop);
		},
		promise: async () => fsp.lchown(MISSING, 0, 0),
		sync: () => {
			fs.lchownSync(MISSING, 0, 0);
		},
	},
	{
		name: "link",
		callback: () => {
			fs.link(MISSING, MISSING, noop);
		},
		promise: async () => fsp.link(MISSING, MISSING),
		sync: () => {
			fs.linkSync(MISSING, MISSING);
		},
	},
	{
		name: "lutimes",
		callback: () => {
			fs.lutimes(MISSING, 0, 0, noop);
		},
		promise: async () => fsp.lutimes(MISSING, 0, 0),
		sync: () => {
			fs.lutimesSync(MISSING, 0, 0);
		},
	},
	{
		name: "mkdir",
		callback: () => {
			fs.mkdir(MISSING, noop);
		},
		promise: async () => fsp.mkdir(MISSING),
		sync: () => {
			fs.mkdirSync(MISSING);
		},
	},
	{
		name: "mkdtemp",
		callback: () => {
			fs.mkdtemp(MISSING, noop);
		},
		promise: async () => {
			await fsp.mkdtemp(MISSING);
		},
		sync: () => {
			fs.mkdtempSync(MISSING);
		},
	},
	{
		name: "rename",
		callback: () => {
			fs.rename(MISSING, MISSING, noop);
		},
		promise: async () => fsp.rename(MISSING, MISSING),
		sync: () => {
			fs.renameSync(MISSING, MISSING);
		},
	},
	{
		name: "rm",
		callback: () => {
			fs.rm(MISSING, noop);
		},
		promise: async () => fsp.rm(MISSING),
		sync: () => {
			fs.rmSync(MISSING);
		},
	},
	{
		name: "rmdir",
		callback: () => {
			fs.rmdir(MISSING, noop);
		},
		promise: async () => fsp.rmdir(MISSING),
		sync: () => {
			fs.rmdirSync(MISSING);
		},
	},
	{
		name: "symlink",
		callback: () => {
			fs.symlink(MISSING, MISSING, noop);
		},
		promise: async () => fsp.symlink(MISSING, MISSING),
		sync: () => {
			fs.symlinkSync(MISSING, MISSING);
		},
	},
	{
		name: "truncate",
		callback: () => {
			fs.truncate(MISSING, noop);
		},
		promise: async () => fsp.truncate(MISSING),
		sync: () => {
			fs.truncateSync(MISSING);
		},
	},
	{
		name: "unlink",
		callback: () => {
			fs.unlink(MISSING, noop);
		},
		promise: async () => fsp.unlink(MISSING),
		sync: () => {
			fs.unlinkSync(MISSING);
		},
	},
	{
		name: "utimes",
		callback: () => {
			fs.utimes(MISSING, 0, 0, noop);
		},
		promise: async () => fsp.utimes(MISSING, 0, 0),
		sync: () => {
			fs.utimesSync(MISSING, 0, 0);
		},
	},
	{
		name: "writeFile",
		callback: () => {
			fs.writeFile(MISSING, "", noop);
		},
		promise: async () => fsp.writeFile(MISSING, ""),
		sync: () => {
			fs.writeFileSync(MISSING, "");
		},
	},
];

function noop(): void {}

describe(blockDiskWrites, () => {
	it.for(CASES)("should make fs.$name throw", (writer, { expect }) => {
		expect.assertions(1);

		blockDiskWrites();

		expect(writer.callback).toThrow(`${MESSAGE} (fs.${writer.name})`);
	});

	it.for(CASES)("should block the synchronous form of fs.$name", (writer, { expect }) => {
		expect.assertions(1);

		blockDiskWrites();

		expect(writer.sync).toThrow(`${MESSAGE} (fs.${writer.name}Sync). ${GUIDANCE}`);
	});

	it.for(CASES)("should make fs/promises $name reject", async (writer, { expect }) => {
		expect.assertions(1);

		blockDiskWrites();

		await expect(writer.promise()).rejects.toThrow(`${MESSAGE} (fs.promises.${writer.name})`);
	});

	it("should make fs.createWriteStream throw", ({ expect }) => {
		expect.assertions(1);

		blockDiskWrites();

		expect(() => fs.createWriteStream(MISSING)).toThrow(`${MESSAGE} (fs.createWriteStream)`);
	});

	it.for(["w", "a", "r+", constants.O_WRONLY, constants.O_RDWR | constants.O_CREAT])(
		"should block an open with the write flag %s",
		async (flags, { expect }) => {
			expect.assertions(3);

			blockDiskWrites();

			expect(() => fs.openSync(MISSING, flags)).toThrow(`${MESSAGE} (fs.openSync)`);
			expect(() => {
				fs.open(MISSING, flags, noop);
			}).toThrow(`${MESSAGE} (fs.open)`);
			await expect(fsp.open(MISSING, flags)).rejects.toThrow(`${MESSAGE} (fs.promises.open)`);
		},
	);

	it("should let an open for reading through", async ({ expect }) => {
		expect.assertions(2);

		blockDiskWrites();

		expect(() => {
			fs.closeSync(fs.openSync(import.meta.filename, "r"));
		}).not.toThrow();

		const handle = await fsp.open(import.meta.filename, constants.O_RDONLY);

		await expect(handle.close()).resolves.toBeUndefined();
	});

	it("should keep one guard when called again", ({ expect }) => {
		expect.assertions(1);

		blockDiskWrites();
		const first = fs.writeFileSync;
		blockDiskWrites();

		expect(fs.writeFileSync).toBe(first);
	});

	it("should let Vitest's snapshot writer through", async ({ expect }) => {
		expect.assertions(1);

		blockDiskWrites();
		const environment = new VitestSnapshotEnvironment();

		await expect(environment.prepareDirectory(import.meta.dirname)).resolves.toBeUndefined();
	});

	it.for([
		{ name: "Istanbul", write: istanbulWrite },
		{ name: "V8", write: v8Write },
	])(
		"should let the $name coverage writer through below a deep stack",
		({ write }, { expect }) => {
			expect.assertions(1);

			blockDiskWrites();
			const deep = Array.from({ length: 20 }).reduce<() => void>(
				(inner) => {
					return () => {
						inner();
					};
				},
				() => {
					fs.rmSync(MISSING, { force: true });
				},
			);

			expect(() => {
				write(deep);
			}).not.toThrow();
		},
	);

	it("should block a snapshot writer outside Vitest", ({ expect }) => {
		expect.assertions(1);

		blockDiskWrites();
		class NodeSnapshotEnvironment {
			public removeSnapshotFile(): void {
				fs.rmSync(MISSING, { force: true });
			}
		}

		const environment = new NodeSnapshotEnvironment();

		expect(() => {
			environment.removeSnapshotFile();
		}).toThrow(`${MESSAGE} (fs.rmSync)`);
	});
});
