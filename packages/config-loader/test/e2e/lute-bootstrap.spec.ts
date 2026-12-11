import {
	type ChildProcessRunner,
	loadConfigAsync,
	loadConfigListAsync,
} from "@isentinel/config-loader";
import { createTemporaryDirectory } from "@isentinel/dev-vitest-utils/integration";
import { fromAny } from "@total-typescript/shoehorn";

import {
	type ExecException,
	execFile,
	type ExecFileOptionsWithStringEncoding,
} from "node:child_process";
import { describe, it } from "vitest";

import { luteBootstrapContract } from "#test/helpers/contract/lute-bootstrap.ts";
import { source } from "#test/helpers/widget.ts";

type Callback = (error: ExecException | null, stdout: string, stderr: string) => void;

function recordBootstrap(output: Array<string>, timeout: number): ChildProcessRunner {
	return fromAny({
		execFile(
			binary: string,
			args: Array<string>,
			options: ExecFileOptionsWithStringEncoding,
			callback: Callback,
		) {
			return execFile(
				binary,
				args,
				{ ...options, timeout, windowsHide: true },
				(error, stdout, stderr) => {
					if (args[0] === "run") {
						output.push(stdout.replaceAll("\r\n", "\n"));
					}

					callback(error, stdout, stderr);
				},
			);
		},
	});
}

async function runFixtureAsync(
	fixture: (typeof luteBootstrapContract)[number],
	timeout: number,
): Promise<{ actual: Array<string>; expected: Array<string> }> {
	const actual: Array<string> = [];
	const request = {
		...(fixture.base === undefined ? {} : { base: fixture.base }),
		cwd: createTemporaryDirectory("config-loader-bootstrap-", fixture.files),
		environment: { WIDGET_LUTE_PATH: "lute" },
		ports: { childProcess: recordBootstrap(actual, timeout) },
	};
	const load = fixture.list === true ? loadConfigListAsync : loadConfigAsync;
	await load(source, request);

	const expected =
		fixture.call === undefined ? [fixture.evaluate] : [fixture.evaluate, fixture.call];
	return { actual, expected };
}

describe("lute bootstrap contract", () => {
	it.for(luteBootstrapContract)(
		"should emit the expected stdout for $title",
		async (fixture, { expect, task }) => {
			expect.assertions(1);

			const { actual, expected } = await runFixtureAsync(fixture, task.timeout);

			expect(actual).toStrictEqual(expected);
		},
	);
});
