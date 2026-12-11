import fs, { constants, type OpenMode } from "node:fs";
import { syncBuiltinESMExports } from "node:module";

interface Rule {
	readonly name: string;
	readonly onlyWriteFlags: boolean;
	readonly rejects: boolean;
}

const PATH_WRITERS = [
	"appendFile",
	"chmod",
	"chown",
	"copyFile",
	"cp",
	"lchown",
	"link",
	"lutimes",
	"mkdir",
	"mkdtemp",
	"rename",
	"rm",
	"rmdir",
	"symlink",
	"truncate",
	"unlink",
	"utimes",
	"writeFile",
] as const;

const READ_ONLY_FLAGS = new Set(["r", "rs", "sr"]);
const WRITE_BITS =
	constants.O_WRONLY |
	constants.O_RDWR |
	constants.O_CREAT |
	constants.O_TRUNC |
	constants.O_APPEND;
const SNAPSHOT_WRITER = /NodeSnapshotEnvironment\.\w+ /;
const VITEST_DIST = /[/\\]vitest[/\\]dist[/\\]/;
const COVERAGE_DIST = /[/\\]@vitest[/\\]coverage-(?:istanbul|v8)[/\\]dist[/\\]/;
const guarded = new WeakSet<object>();

/**
 * Replaces every `node:fs` call that writes the real disk with one that
 * throws, or rejects for `fs/promises`. An `open` with a read-only flag,
 * Vitest's snapshot writer, and the coverage writers still go through.
 */
export function blockDiskWrites(): void {
	guardPathWriters();
	guardOpens();
	syncBuiltinESMExports();
}

function writes(flags: OpenMode | undefined): boolean {
	if (typeof flags === "number") {
		return (flags & WRITE_BITS) !== 0;
	}

	return typeof flags === "string" && !READ_ONLY_FLAGS.has(flags);
}

function isVitestWriterFrame(frame: string): boolean {
	return COVERAGE_DIST.test(frame) || (SNAPSHOT_WRITER.test(frame) && VITEST_DIST.test(frame));
}

function isVitestWriter(): boolean {
	const { stackTraceLimit } = Error;
	Error.stackTraceLimit = Infinity;
	const probe = new Error("stack probe");
	Error.stackTraceLimit = stackTraceLimit;
	return String(probe.stack).split("\n").some(isVitestWriterFrame);
}

function guard<T extends object>(
	options: Rule & { readonly property: keyof T & string; readonly target: T },
): void {
	const { property, target } = options;
	const original = target[property];
	if (typeof original !== "function" || guarded.has(original)) {
		return;
	}

	const proxy = new Proxy(original, {
		// eslint-disable-next-line better-max-params/better-max-params -- ProxyHandler fixes the apply trap signature.
		apply(callee, thisArgument, args: Partial<Parameters<typeof fs.openSync>>) {
			const isAllowed = (options.onlyWriteFlags && !writes(args[1])) || isVitestWriter();
			if (isAllowed) {
				// oxlint-disable-next-line typescript/no-unsafe-return -- the guard returns whatever the fs call returns.
				return callee.apply(thisArgument, args);
			}

			const error = new Error(
				`Tests in this project may not write the real disk (${options.name}). Load fixtures into memfs or move the test to test/contract/.`,
			);
			if (options.rejects) {
				return Promise.reject(error);
			}

			throw error;
		},
	});
	guarded.add(proxy);
	Object.defineProperty(target, property, { configurable: true, value: proxy, writable: true });
}

function guardPathWriters(): void {
	for (const property of PATH_WRITERS) {
		const sync = `${property}Sync` as const;
		guard({
			name: `fs.${property}`,
			onlyWriteFlags: false,
			property,
			rejects: false,
			target: fs,
		});
		guard({
			name: `fs.${sync}`,
			onlyWriteFlags: false,
			property: sync,
			rejects: false,
			target: fs,
		});
		guard({
			name: `fs.promises.${property}`,
			onlyWriteFlags: false,
			property,
			rejects: true,
			target: fs.promises,
		});
	}
}

function guardOpens(): void {
	guard({
		name: "fs.createWriteStream",
		onlyWriteFlags: false,
		property: "createWriteStream",
		rejects: false,
		target: fs,
	});
	guard({ name: "fs.open", onlyWriteFlags: true, property: "open", rejects: false, target: fs });
	guard({
		name: "fs.openSync",
		onlyWriteFlags: true,
		property: "openSync",
		rejects: false,
		target: fs,
	});
	guard({
		name: "fs.promises.open",
		onlyWriteFlags: true,
		property: "open",
		rejects: true,
		target: fs.promises,
	});
}

blockDiskWrites();
