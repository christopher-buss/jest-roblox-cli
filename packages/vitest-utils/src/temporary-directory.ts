import type * as nodeFileSystem from "node:fs";
import path from "node:path";

/** What a temporary directory needs from its environment. */
export interface TemporaryDirectoryHost {
	/** The file system the directory lives on. */
	readonly fileSystem: Pick<
		typeof nodeFileSystem,
		"mkdirSync" | "mkdtempSync" | "realpathSync" | "rmSync" | "writeFileSync"
	>;
	/**
	 * Registers a cleanup to run when the current test finishes.
	 *
	 * @param cleanup - Removes what the test created.
	 */
	readonly onTestFinished: (cleanup: () => void) => void;
	/** The directory new temporary directories go under. */
	readonly root: string;
}

/**
 * Creates a directory under the host root, writes `files` into it, and removes
 * it when the current test finishes.
 *
 * @param prefix - The start of the directory name.
 * @param files - File contents, keyed by path relative to the directory.
 * @returns The directory's real path.
 */
export type CreateTemporaryDirectory = (prefix: string, files?: Record<string, string>) => string;

const REMOVE_RETRIES = 5;

/**
 * Creates a directory under the host root and removes it when the test that
 * owns `onTestFinished` finishes.
 *
 * @param options - The test's cleanup hook and the directory name prefix.
 * @returns The directory's real path.
 */
export type ContextTemporaryDirectory = (options: {
	/** Registers the cleanup that removes the directory. */
	readonly onTestFinished: TemporaryDirectoryHost["onTestFinished"];
	/** The start of the directory name. */
	readonly prefix: string;
}) => string;

export function bindTemporaryDirectory({
	fileSystem,
	onTestFinished,
	root,
}: TemporaryDirectoryHost): CreateTemporaryDirectory {
	return (prefix, files = {}) => {
		const directory = fileSystem.realpathSync(fileSystem.mkdtempSync(path.join(root, prefix)));
		onTestFinished(() => {
			fileSystem.rmSync(directory, {
				force: true,
				maxRetries: REMOVE_RETRIES,
				recursive: true,
			});
		});
		for (const [name, content] of Object.entries(files)) {
			const destination = path.join(directory, name);
			fileSystem.mkdirSync(path.dirname(destination), { recursive: true });
			fileSystem.writeFileSync(destination, content);
		}

		return directory;
	};
}

export function bindContextTemporaryDirectory(
	host: Pick<TemporaryDirectoryHost, "fileSystem" | "root">,
): ContextTemporaryDirectory {
	return ({ onTestFinished, prefix }) => {
		return bindTemporaryDirectory({ ...host, onTestFinished })(prefix);
	};
}
