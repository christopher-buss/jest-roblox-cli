import type * as nodeFs from "node:fs";
import type path from "node:path";
import type { ExpectStatic, TestContext } from "vitest";

export interface CaseInput extends FileSystemContractSubject {
	readonly expect: ExpectStatic;
	readonly join: (...names: Array<string>) => string;
}

export type ContractCase = readonly [
	title: string,
	run: (input: CaseInput) => void,
	options?: { readonly posixOnly: true },
];

export type CreateSubject = (context: TestContext) => FileSystemContractSubject;

type FileSystem = Pick<
	typeof nodeFs,
	| "appendFileSync"
	| "copyFileSync"
	| "existsSync"
	| "lstatSync"
	| "mkdirSync"
	| "openSync"
	| "readdirSync"
	| "readFileSync"
	| "realpathSync"
	| "renameSync"
	| "rmdirSync"
	| "rmSync"
	| "statSync"
	| "symlinkSync"
	| "unlinkSync"
	| "writeFileSync"
>;

interface FileSystemContractSubject {
	readonly caseSensitive: boolean;
	readonly fileSystem: FileSystem;
	readonly paths: Pick<typeof path, "join" | "toNamespacedPath">;
	readonly root: string;
}

export function errorCode(action: () => void): string | undefined {
	try {
		action();
	} catch (err) {
		if (err instanceof Error && "code" in err && typeof err.code === "string") {
			return err.code;
		}

		throw err;
	}

	return undefined;
}

export function seed({ fileSystem, join }: CaseInput): void {
	fileSystem.mkdirSync(join("full/sub"), { recursive: true });
	fileSystem.mkdirSync(join("empty"));
	fileSystem.writeFileSync(join("full/sub/x.txt"), "x");
	fileSystem.writeFileSync(join("a.txt"), "A");
	fileSystem.writeFileSync(join("b.txt"), "B");
}
