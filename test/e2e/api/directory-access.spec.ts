import { fromAny } from "@total-typescript/shoehorn";

import { execFile } from "node:child_process";
import { rm } from "node:fs/promises";
import path from "node:path";
import nodeProcess from "node:process";
import { describe, it, vi } from "vitest";

import {
	checkPluginsAccessAsync,
	type DirectoryAccessOptions,
} from "#src/backends/studio/directory-access.ts";
import { createSandboxDirectory } from "#test/helpers/e2e/sandbox-root.ts";

const SEA_BUNDLE = path.resolve(import.meta.dirname, "../../../dist/sea/sea-entry.cjs");

type ExecCallback = (cause: Error | null, stdout: string, stderr: string) => void;

function recordingChildProcess(leadingArgs: Array<string>) {
	const answers: Array<string> = [];
	const childProcess = fromAny<DirectoryAccessOptions["childProcess"], unknown>({
		execFile: (
			...[file, args, options, callback]: [string, Array<string>, object, ExecCallback]
		) => {
			return execFile(
				file,
				[...leadingArgs, ...args],
				{ ...options, windowsHide: true },
				(...result) => {
					answers.push(result[1]);
					callback(...result);
				},
			);
		},
	});
	return { answers, childProcess };
}

describe("plugins folder check in a real process", () => {
	it.for([
		{ name: "the node script", isSingleExecutable: false, leadingArgs: [] },
		{
			name: "the node script under an inherited NODE_OPTIONS",
			isSingleExecutable: false,
			leadingArgs: [],
			nodeOptions: "--input-type=module",
		},
		{
			name: "the single executable entry",
			isSingleExecutable: true,
			leadingArgs: [SEA_BUNDLE],
		},
	])(
		"should report ENOENT for a missing folder and nothing for its readable parent through $name",
		async ({ isSingleExecutable, leadingArgs, nodeOptions }, { expect, onTestFinished }) => {
			expect.assertions(1);

			vi.stubEnv("NODE_OPTIONS", nodeOptions);
			const sandbox = createSandboxDirectory();
			onTestFinished(async () => {
				await rm(sandbox, { force: true, recursive: true });
			});
			const { answers, childProcess } = recordingChildProcess(leadingArgs);

			await checkPluginsAccessAsync({
				childProcess,
				directory: `${sandbox.replaceAll("\\", "/")}/missing`,
				execPath: nodeProcess.execPath,
				isSingleExecutable,
			});

			expect(answers).toStrictEqual(["ENOENT", ""]);
		},
	);
});
