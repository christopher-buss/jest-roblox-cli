import type { ChildProcessRunner } from "../../process/child-process.ts";

export interface RojoBuildOptions {
	readonly childProcess: ChildProcessRunner;
	readonly outputPath: string;
	readonly projectPath: string;
}

interface RojoFailure {
	cause: Error;
	stderr: string;
}

export async function buildWithRojoAsync({
	childProcess,
	outputPath,
	projectPath,
}: RojoBuildOptions): Promise<void> {
	const failure = await runRojoAsync({ childProcess, outputPath, projectPath });
	if (failure === undefined) {
		return;
	}

	const { cause, stderr } = failure;
	if ("code" in cause && cause.code === "ENOENT") {
		throw new Error("rojo was not found on PATH");
	}

	const reported = stderr.trim();
	const message = reported === "" ? "rojo build failed" : `rojo build failed: ${reported}`;
	throw new Error(message, { cause });
}

async function runRojoAsync({
	childProcess,
	outputPath,
	projectPath,
}: Required<RojoBuildOptions>): Promise<RojoFailure | undefined> {
	return new Promise((resolve) => {
		childProcess.execFile(
			"rojo",
			["build", projectPath, "-o", outputPath],
			{ windowsHide: true },
			(...[cause, , stderr]: [Error | null, string, string]) => {
				resolve(cause === null ? undefined : { cause, stderr });
			},
		);
	});
}
