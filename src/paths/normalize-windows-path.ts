import * as path from "node:path";

const DRIVE_LETTER_START_REGEX = /^[A-Za-z]:\//;
const DRIVE_LETTER_PREFIX = /^[A-Za-z]:/;

export function dropDriveLetter(input: string): string {
	return input.replace(DRIVE_LETTER_PREFIX, "");
}

export function isAbsolutePath(input: string): boolean {
	return input.startsWith("/") || DRIVE_LETTER_START_REGEX.test(input);
}

export function isPathInside(directory: string, candidate: string): boolean {
	const relative = normalizeWindowsPath(path.relative(directory, candidate));
	return !relative.startsWith("..") && !isAbsolutePath(relative);
}

export function resolveFromDirectory(directory: string, filePath: string): string {
	const normalized = normalizeWindowsPath(filePath);
	return isAbsolutePath(normalized)
		? normalized
		: normalizeWindowsPath(path.resolve(directory, normalized));
}

const TRAILING_SLASH = /\/$/;

const UNC_SHARE_REGEX = /^\/\/[^/]+\/[^/]+/;
const DRIVE_ROOT_REGEX = /^[A-Za-z]:(?=\/)/;

/** A directory in the one POSIX spelling `toPosixRoot` reduces it to. */
export type PosixRoot = PosixRootBrand & string;

/** Type-only brand that marks a string as a {@link PosixRoot}. */
interface PosixRootBrand {
	/** Present only in the type; no runtime value carries it. */
	readonly isPosixRoot: true;
}

interface NamespaceSplit {
	body: string;
	stem: string;
}

export function normalizeWindowsPath(input = ""): string {
	return input
		.replace(/\\/g, "/")
		.replace(DRIVE_LETTER_START_REGEX, (driveLetterMatch) => driveLetterMatch.toUpperCase());
}

export function toPosixRoot(directoryPath: string): PosixRoot {
	const normalized = normalizeWindowsPath(directoryPath);
	const namespace = splitNamespace(normalized);
	if (namespace === undefined) {
		return asPosixRoot(path.posix.normalize(normalized).replace(TRAILING_SLASH, ""));
	}

	// The leading `/` stops a parent segment from climbing out of the namespace.
	const body = path.posix.normalize(`/${namespace.body}`);
	// A bare namespace keeps its `/`, or `isAbsolutePath` reads it as relative.
	const tail = body === "/" ? body : body.replace(TRAILING_SLASH, "");
	return asPosixRoot(namespace.stem + tail);
}

export function rootPrefix(root: PosixRoot): string {
	if (root === ".") {
		return "";
	}

	return root.endsWith("/") ? root : `${root}/`;
}

export function underRoot(root: PosixRoot, relativePath: string): string {
	return rootPrefix(root) + relativePath;
}

export function relativeToRoot(root: PosixRoot, key: string): string | undefined {
	const prefix = rootPrefix(root);
	if (prefix === "") {
		return isAbsolutePath(key) ? undefined : key;
	}

	return key.startsWith(prefix) ? key.slice(prefix.length) : undefined;
}

export function isWithinRoot(target: string, root: string): boolean {
	return target === root || target.startsWith(`${root}/`);
}

function splitNamespace(normalizedPath: string): NamespaceSplit | undefined {
	const share = UNC_SHARE_REGEX.exec(normalizedPath)?.[0];
	if (share !== undefined) {
		return { body: normalizedPath.slice(share.length), stem: share };
	}

	const drive = DRIVE_ROOT_REGEX.exec(normalizedPath)?.[0];
	if (drive !== undefined) {
		return { body: normalizedPath.slice(drive.length), stem: drive };
	}

	return normalizedPath.startsWith("/") ? { body: normalizedPath, stem: "" } : undefined;
}

function asPosixRoot(canonical: string): PosixRoot {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- brands the canonical spelling produced by toPosixRoot
	return canonical as PosixRoot;
}
