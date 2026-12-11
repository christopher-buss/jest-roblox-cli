import process from "node:process";
import { describe, it } from "vitest";

import type { CreateSubject } from "#test/helpers/contract/case.ts";
import { CONTENT_CASES } from "#test/helpers/contract/content-cases.ts";
import { ERROR_CASES } from "#test/helpers/contract/error-cases.ts";

const CASES = [...CONTENT_CASES, ...ERROR_CASES];

export type FileSystemGap = (typeof CASES)[number][0];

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
