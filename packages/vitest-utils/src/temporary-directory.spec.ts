import { fromAny } from "@total-typescript/shoehorn";

import { memfs } from "memfs";
import path from "node:path";
import { describe, it } from "vitest";

import {
	bindContextTemporaryDirectory,
	bindTemporaryDirectory,
	type TemporaryDirectoryHost,
} from "./temporary-directory.ts";

const ROOT = path.resolve("/temp");

interface HostFixture {
	readonly cleanups: Array<() => void>;
	readonly fs: ReturnType<typeof memfs>["fs"];
	readonly host: TemporaryDirectoryHost;
	readonly removals: Array<unknown>;
}

function createHost(): HostFixture {
	const { fs } = memfs();
	fs.mkdirSync(ROOT, { recursive: true });
	const cleanups: Array<() => void> = [];
	const removals: Array<unknown> = [];
	const fileSystem = fromAny<TemporaryDirectoryHost["fileSystem"], typeof fs>(fs);
	return {
		cleanups,
		fs,
		host: {
			fileSystem: {
				...fileSystem,
				rmSync: (target, options) => {
					removals.push(options);
					fileSystem.rmSync(target, options);
				},
			},
			onTestFinished: (cleanup) => {
				cleanups.push(cleanup);
			},
			root: ROOT,
		},
		removals,
	};
}

describe(bindTemporaryDirectory, () => {
	it("should create a directory named by the prefix under the root", ({ expect }) => {
		expect.assertions(2);

		const { fs, host } = createHost();
		const directory = bindTemporaryDirectory(host)("case-");

		expect(path.dirname(directory)).toBe(String(fs.realpathSync(ROOT)));
		expect(path.basename(directory)).toStartWith("case-");
	});

	it("should write the files, creating their parent directories", ({ expect }) => {
		expect.assertions(1);

		const { fs, host } = createHost();
		const directory = bindTemporaryDirectory(host)("case-", { "a/b/c.txt": "content" });

		expect(fs.readFileSync(path.join(directory, "a/b/c.txt"), "utf8")).toBe("content");
	});

	it("should remove the directory with retries when the test finishes", ({ expect }) => {
		expect.assertions(3);

		const { cleanups, fs, host, removals } = createHost();
		const directory = bindTemporaryDirectory(host)("case-", { "file.txt": "x" });

		expect(cleanups).toHaveLength(1);

		cleanups[0]!();

		expect(fs.existsSync(directory)).toBeFalse();
		expect(removals).toStrictEqual([{ force: true, maxRetries: 5, recursive: true }]);
	});
});

describe(bindContextTemporaryDirectory, () => {
	it("should register the removal with the hook each call passes", ({ expect }) => {
		expect.assertions(3);

		const { fs, host } = createHost();
		const cleanups: Array<() => void> = [];
		const directory = bindContextTemporaryDirectory(host)({
			onTestFinished: (cleanup) => {
				cleanups.push(cleanup);
			},
			prefix: "context-",
		});

		expect(path.basename(directory)).toStartWith("context-");
		expect(cleanups).toHaveLength(1);

		cleanups[0]!();

		expect(fs.existsSync(directory)).toBeFalse();
	});
});
