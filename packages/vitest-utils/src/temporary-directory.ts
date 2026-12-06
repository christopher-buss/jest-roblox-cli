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

const REMOVE_OPTIONS = { force: true, maxRetries: 5, recursive: true };
const ASYNC_CLEANUP_TIMEOUT = 60_000;

/**
 * Creates a directory under the host root and removes it when the test that
 * owns `onTestFinished` finishes.
 *
 * @param options - The test's cleanup hook and the directory name prefix.
 * @returns The directory's real path.
 */
export type ContextTemporaryDirectory = (
	options: (
		| {
				/**
				 * Uses asynchronous removal with an extended cleanup timeout.
				 */
				readonly cleanup: "async";
				/** Registers the asynchronous removal and its timeout. */
				readonly onTestFinished: (
					cleanup: () => Promise<void> | void,
					timeout?: number,
				) => void;
		  }
		| {
				/** Omits the override to use synchronous removal. */
				readonly cleanup?: undefined;
				/** Registers the cleanup that removes the directory. */
				readonly onTestFinished: TemporaryDirectoryHost["onTestFinished"];
		  }
	) & {
		/** The start of the directory name. */
		readonly prefix: string;
	},
) => string;

type DirectoryHost = Pick<TemporaryDirectoryHost, "fileSystem" | "root">;

export function bindTemporaryDirectory({
	fileSystem,
	onTestFinished,
	root,
}: TemporaryDirectoryHost): CreateTemporaryDirectory {
	return (prefix, files = {}) => {
		const directory = makeDirectory({ fileSystem, root }, prefix);
		onTestFinished(() => {
			fileSystem.rmSync(directory, REMOVE_OPTIONS);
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
	host: DirectoryHost & { readonly removeAsync: typeof nodeFileSystem.promises.rm },
): ContextTemporaryDirectory {
	return ({ cleanup, onTestFinished, prefix }) => {
		if (cleanup === undefined) {
			return bindTemporaryDirectory({ ...host, onTestFinished })(prefix);
		}

		const directory = makeDirectory(host, prefix);
		onTestFinished(
			async () => host.removeAsync(directory, REMOVE_OPTIONS),
			ASYNC_CLEANUP_TIMEOUT,
		);
		return directory;
	};
}

function makeDirectory({ fileSystem, root }: DirectoryHost, prefix: string): string {
	return fileSystem.realpathSync(fileSystem.mkdtempSync(path.join(root, prefix)));
}
