import { type } from "arktype";

import { startFakeOpenCloudServerAsync } from "#test/helpers/integration/fake-open-cloud/fake-open-cloud.ts";
import {
	buildPassingJestOutput,
	createOpenCloudEnvironment,
	runCliAsync,
} from "#test/helpers/integration/helpers.ts";

export interface PartialRunResult {
	exitCode: number;
	patterns: Array<string>;
	scripts: string;
	stderr: string;
	stdout: string;
}

export const PARTIAL_RUN_TIMEOUT_MS = 60_000;

const TEST_PATH_PATTERN = /"testPathPattern":("(?:[^"\\]|\\.)*")/g;
const jsonString = type("string.json.parse").to("string");

export async function runPartialAsync(cwd: string, args: Array<string>): Promise<PartialRunResult> {
	const server = await startFakeOpenCloudServerAsync([{ jestOutput: buildPassingJestOutput() }]);

	const result = await runCliAsync(["--backend", "open-cloud", ...args], {
		cwd,
		env: { ...createOpenCloudEnvironment(server.baseUrl), TIMING: "1" },
		timeoutMs: PARTIAL_RUN_TIMEOUT_MS,
	});

	const scripts = server.requests.map((request) => request.script).join("\n");
	return {
		exitCode: result.exitCode,
		patterns: Array.from(scripts.matchAll(TEST_PATH_PATTERN), ([, literal]) => {
			return jsonString.assert(literal);
		}),
		scripts,
		stderr: result.stderr,
		stdout: result.stdout,
	};
}
