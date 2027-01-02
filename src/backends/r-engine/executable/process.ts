import { errorMessage } from "../../../errors/error-message.ts";
import type { ChildProcessRunner } from "../../../process/child-process.ts";

export interface RengineBatchOutput {
	readonly exitCode: null | number;
	readonly stderr: string;
	readonly stdout: string;
}

export interface RengineLauncher {
	readVersion(rEnginePath: string): string;
	runBatchAsync(request: RengineBatchRequest): Promise<RengineBatchOutput>;
}

interface RengineBatchRequest {
	readonly input: string;
	readonly rEnginePath: string;
}

export function createRengineLauncher(childProcess: ChildProcessRunner): RengineLauncher {
	return {
		readVersion: (rEnginePath) => readVersion(childProcess, rEnginePath),
		runBatchAsync: async (request) => runBatchAsync(childProcess, request),
	};
}

function readVersion(childProcess: ChildProcessRunner, rEnginePath: string): string {
	try {
		return childProcess.execFileSync(rEnginePath, ["--version"], {
			encoding: "utf-8",
			windowsHide: true,
		});
	} catch (err) {
		throw new Error(
			`The r-engine backend could not run "${rEnginePath} --version": ${errorMessage(err)}. ` +
				"Install r-engine (https://github.com/Anime-Vanguards/r-engine) or set rEnginePath.",
		);
	}
}

async function runBatchAsync(
	childProcess: ChildProcessRunner,
	{ input, rEnginePath }: RengineBatchRequest,
): Promise<RengineBatchOutput> {
	return new Promise((resolve, reject) => {
		const child = childProcess.spawn(rEnginePath, ["run", "--batch", "-"], {
			stdio: ["pipe", "pipe", "pipe"],
			windowsHide: true,
		});
		const stdout: Array<string> = [];
		const stderr: Array<string> = [];
		child.stdout.setEncoding("utf-8");
		child.stdout.on("data", (chunk: string) => {
			stdout.push(chunk);
		});
		child.stderr.setEncoding("utf-8");
		child.stderr.on("data", (chunk: string) => {
			stderr.push(chunk);
		});
		child.on("error", reject);
		child.on("close", (exitCode: null | number) => {
			resolve({ exitCode, stderr: stderr.join(""), stdout: stdout.join("") });
		});
		child.stdin.end(input);
	});
}
