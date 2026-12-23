import { constants } from "node:fs";

import { type ContractCase, errorCode, seed } from "#test/helpers/contract/case.ts";

const MISSING_CHILD = "missing/child";

export const ERROR_CASES = [
	[
		"should copy over a file and refuse to with COPYFILE_EXCL",
		(input) => {
			const { expect, fileSystem, join } = input;
			expect.assertions(2);

			seed(input);
			fileSystem.copyFileSync(join("a.txt"), join("b.txt"));

			expect(fileSystem.readFileSync(join("b.txt"), "utf8")).toBe("A");
			expect(
				errorCode(() => {
					fileSystem.copyFileSync(join("a.txt"), join("b.txt"), constants.COPYFILE_EXCL);
				}),
			).toBe("EEXIST");
		},
	],
	[
		"should create directories and refuse to recreate one",
		(input) => {
			const { expect, fileSystem, join, paths } = input;
			expect.assertions(3);

			seed(input);

			const firstCreated = join("new");
			expect(fileSystem.mkdirSync(join("new/deeper"), { recursive: true })).toBeOneOf([
				firstCreated,
				paths.toNamespacedPath(firstCreated),
			]);
			expect(fileSystem.mkdirSync(join("full"), { recursive: true })).toBeUndefined();
			expect(
				errorCode(() => {
					fileSystem.mkdirSync(join("full"));
				}),
			).toBe("EEXIST");
		},
	],
	[
		"should name the full path when mkdir misses a parent",
		({ expect, fileSystem, join }) => {
			expect.assertions(1);

			expect(() => {
				fileSystem.mkdirSync(join(MISSING_CHILD));
			}).toThrow(expect.objectContaining({ code: "ENOENT", path: join(MISSING_CHILD) }));
		},
	],
	[
		"should find nothing below a file",
		(input) => {
			const { expect, fileSystem, join } = input;
			expect.assertions(2);

			seed(input);
			const below = join("a.txt/child");

			expect(fileSystem.statSync(below, { throwIfNoEntry: false })).toBeUndefined();
			expect(
				errorCode(() => {
					fileSystem.statSync(below);
				}),
			).toBeOneOf(["ENOTDIR", "ENOENT"]);
		},
	],
	[
		"should find a directory through a trailing slash",
		(input) => {
			const { expect, fileSystem, join } = input;
			expect.assertions(1);

			seed(input);

			expect(fileSystem.existsSync(`${join("full")}/`)).toBeTrue();
		},
	],
	[
		"should refuse to move a directory into itself",
		(input) => {
			const { expect, fileSystem, join } = input;
			expect.assertions(1);

			seed(input);

			expect(
				errorCode(() => {
					fileSystem.renameSync(join("full"), join("full/sub/inner"));
				}),
			).toBeOneOf(["EINVAL", "EPERM"]);
		},
	],
	[
		"should refuse to open an existing file for exclusive creation",
		(input) => {
			const { expect, fileSystem, join } = input;
			expect.assertions(1);

			seed(input);

			expect(
				errorCode(() => {
					fileSystem.openSync(join("a.txt"), "wx");
				}),
			).toBe("EEXIST");
		},
	],
	[
		"should refuse to rename a directory over a non-empty directory",
		(input) => {
			const { expect, fileSystem, join } = input;
			expect.assertions(1);

			seed(input);

			expect(
				errorCode(() => {
					fileSystem.renameSync(join("empty"), join("full"));
				}),
			).toBeOneOf(["ENOTEMPTY", "EPERM"]);
		},
	],
	[
		"should refuse to rename a file over a directory",
		(input) => {
			const { expect, fileSystem, join } = input;
			expect.assertions(1);

			seed(input);

			expect(
				errorCode(() => {
					fileSystem.renameSync(join("a.txt"), join("empty"));
				}),
			).toBeOneOf(["EISDIR", "EPERM"]);
		},
	],
	[
		"should reject an empty path",
		({ expect, fileSystem }) => {
			expect.assertions(1);

			expect(
				errorCode(() => {
					fileSystem.readFileSync("");
				}),
			).toBe("ENOENT");
		},
	],
	[
		"should reject missing paths unless forced",
		(input) => {
			const { expect, fileSystem, join } = input;
			expect.assertions(5);

			seed(input);

			expect(
				errorCode(() => {
					fileSystem.statSync(join("missing"));
				}),
			).toBe("ENOENT");
			expect(fileSystem.statSync(join("missing"), { throwIfNoEntry: false })).toBeUndefined();
			expect(
				errorCode(() => {
					fileSystem.writeFileSync(join(MISSING_CHILD), "");
				}),
			).toBe("ENOENT");
			expect(
				errorCode(() => {
					fileSystem.rmSync(join("missing"));
				}),
			).toBe("ENOENT");
			expect(
				errorCode(() => {
					fileSystem.rmSync(join("missing"), { force: true });
				}),
			).toBeUndefined();
		},
	],
	[
		"should reject reading a directory and listing or writing under a file",
		(input) => {
			const { expect, fileSystem, join } = input;
			expect.assertions(4);

			seed(input);

			expect(
				errorCode(() => {
					fileSystem.readFileSync(join("full"));
				}),
			).toBe("EISDIR");
			expect(
				errorCode(() => {
					fileSystem.readdirSync(join("a.txt"));
				}),
			).toBe("ENOTDIR");
			expect(
				errorCode(() => {
					fileSystem.writeFileSync(join("a.txt/child"), "");
				}),
			).toBeOneOf(["ENOTDIR", "ENOENT"]);
			expect(
				errorCode(() => {
					fileSystem.rmdirSync(join("a.txt"));
				}),
			).toBeOneOf(["ENOTDIR", "ENOENT"]);
		},
	],
	[
		"should reject removing a non-empty directory without recursion",
		(input) => {
			const { expect, fileSystem, join } = input;
			expect.assertions(2);

			seed(input);

			expect(
				errorCode(() => {
					fileSystem.rmdirSync(join("full"));
				}),
			).toBe("ENOTEMPTY");

			fileSystem.rmSync(join("full"), { recursive: true });

			expect(fileSystem.existsSync(join("full"))).toBeFalse();
		},
	],
	[
		"should reject removing or copying a directory as a file",
		(input) => {
			const { expect, fileSystem, join } = input;
			expect.assertions(3);

			seed(input);

			expect(
				errorCode(() => {
					fileSystem.rmSync(join("empty"));
				}),
			).toBe("ERR_FS_EISDIR");
			expect(
				errorCode(() => {
					fileSystem.unlinkSync(join("empty"));
				}),
			).toBeOneOf(["EISDIR", "EPERM"]);
			expect(
				errorCode(() => {
					fileSystem.copyFileSync(join("full"), join("copy"));
				}),
			).toBeOneOf(["EISDIR", "ENOTSUP", "EPERM"]);
		},
	],
] as const satisfies ReadonlyArray<ContractCase>;
