import path from "node:path";
import process from "node:process";
import { describe, it, type TestContext } from "vitest";

import type { CreateSubject } from "#test/helpers/contract/case.ts";
import { CONTENT_CASES } from "#test/helpers/contract/content-cases.ts";
import { ERROR_CASES } from "#test/helpers/contract/error-cases.ts";

const CASES = [...CONTENT_CASES, ...ERROR_CASES];

export type FileSystemGap = (typeof CASES)[number][0];

interface TemporaryDirectorySubject {
	readonly createTemporaryDirectory: (prefix: string, files: Record<string, string>) => string;
	readonly createTestTemporaryDirectory: (
		options: (
			| {
					readonly cleanup: "async";
					readonly onTestFinished: (
						cleanup: () => Promise<void> | void,
						timeout?: number,
					) => void;
			  }
			| {
					readonly cleanup?: undefined;
					readonly onTestFinished: (cleanup: () => void) => void;
			  }
		) & { readonly prefix: string },
	) => string;
	readonly fileSystem: {
		readonly existsSync: (file: string) => boolean;
		readonly readFileSync: (file: string, encoding: "utf8") => string;
	};
	readonly root: string;
}

type CreateDirectorySubject = (context: TestContext) => TemporaryDirectorySubject;

export function describeFileSystemContract(
	name: string,
	contract: { readonly create: CreateSubject; readonly knownGaps: ReadonlyArray<FileSystemGap> },
): void {
	const gaps = new Set<string>(contract.knownGaps);
	describe(`file system contract: ${name}`, () => {
		for (const [title, run, options] of CASES) {
			const test = gaps.has(title)
				? it.fails
				: it.skipIf(options?.posixOnly === true && process.platform === "win32");
			test(title, (context) => {
				const subject = contract.create(context);
				run({
					...subject,
					expect: context.expect,
					join: (...names) => subject.paths.join(subject.root, ...names),
				});
			});
		}
	});
}

// oxlint-disable-next-line id-length -- Match the describeFileSystemContract naming pattern.
export function describeTemporaryDirectoryContract(
	name: string,
	{ create }: { readonly create: CreateDirectorySubject },
): void {
	describe(`temporary directory contract: ${name}`, () => {
		it("should create the files under the temporary root", (context) => {
			const { expect } = context;
			expect.assertions(2);

			const { createTemporaryDirectory, fileSystem, root } = create(context);
			const directory = createTemporaryDirectory("vitest-utils-", { "nested/file.txt": "x" });
			const file = path.join(directory, "nested/file.txt");

			expect(directory).toStartWith(root);
			expect(fileSystem.readFileSync(file, "utf8")).toBe("x");
		});

		it("should register the removal with the given test context", (context) => {
			verifyContextCleanup(context, create(context));
		});

		it("should remove the directory through the async cleanup", async (context) => {
			await verifyRemovalAsync(context, create(context));
		});
	});
}

function verifyContextCleanup(
	{ expect, onTestFinished }: TestContext,
	{ createTestTemporaryDirectory, fileSystem, root }: TemporaryDirectorySubject,
): void {
	expect.assertions(3);

	const cleanups: Array<() => void> = [];
	const directory = createTestTemporaryDirectory({
		onTestFinished: (cleanup) => {
			cleanups.push(cleanup);
			onTestFinished(cleanup);
		},
		prefix: "vitest-utils-context-",
	});

	expect(directory).toStartWith(path.join(root, "vitest-utils-context-"));
	expect(cleanups).toHaveLength(1);

	cleanups[0]?.();

	expect(fileSystem.existsSync(directory)).toBeFalse();
}

async function verifyRemovalAsync(
	{ expect, onTestFinished }: TestContext,
	{ createTestTemporaryDirectory, fileSystem }: TemporaryDirectorySubject,
): Promise<void> {
	expect.assertions(3);

	const cleanups: Array<() => Promise<void> | void> = [];
	const directory = createTestTemporaryDirectory({
		cleanup: "async",
		onTestFinished: (cleanup, timeout) => {
			cleanups.push(cleanup);
			onTestFinished(async () => {
				await cleanups.pop()?.();
			}, timeout);
		},
		prefix: "vitest-utils-async-",
	});

	expect(fileSystem.existsSync(directory)).toBeTrue();
	expect(cleanups).toHaveLength(1);

	await cleanups.pop()?.();

	expect(fileSystem.existsSync(directory)).toBeFalse();
}
