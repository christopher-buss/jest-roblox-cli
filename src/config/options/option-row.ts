import type { Type } from "arktype";
import type { Except } from "type-fest";

import type { CliOptions } from "../resolved/resolved-config.ts";

export type OptionLocation = "cli" | "project" | "root" | "test-global" | "test-shared";

export type HelpSection =
	| "Backend"
	| "Config"
	| "Coverage"
	| "Filtering"
	| "General"
	| "Open Cloud"
	| "Output"
	| "Type tests"
	| "Workspace";

/** Keys whose config value may be a `(defaults) => merged` function. */
export type MergerKey =
	| "collectCoverageFrom"
	| "coverageCopyIgnorePatterns"
	| "coveragePathIgnorePatterns"
	| "coverageReporters"
	| "coverageThreshold"
	| "formatters"
	| "luauRoots"
	| "reporters"
	| "roots"
	| "selectProjects"
	| "setupFiles"
	| "setupFilesAfterEnv"
	| "snapshotFormat"
	| "snapshotSerializers"
	| "testMatch"
	| "testPathIgnorePatterns";

export const MERGER_KINDS: Readonly<Record<MergerKey, "array" | "object">> = {
	collectCoverageFrom: "array",
	coverageCopyIgnorePatterns: "array",
	coveragePathIgnorePatterns: "array",
	coverageReporters: "array",
	coverageThreshold: "object",
	formatters: "array",
	luauRoots: "array",
	reporters: "array",
	roots: "array",
	selectProjects: "array",
	setupFiles: "array",
	setupFilesAfterEnv: "array",
	snapshotFormat: "object",
	snapshotSerializers: "array",
	testMatch: "array",
	testPathIgnorePatterns: "array",
};

export type CliOnlyKey =
	| "affectedSince"
	| "apiKey"
	| "bail"
	| "changed"
	| "config"
	| "experimentalVmParallel"
	| "files"
	| "fileWorkers"
	| "headed"
	| "help"
	| "isolate"
	| "packages"
	| "project"
	| "related"
	| "typecheck"
	| "typecheckOnly"
	| "typecheckTsconfig"
	| "version"
	| "workspace"
	| "workspaceRoot";

export interface AnyCliFlag extends FlagBase {
	readonly bare?: (next: string) => boolean;
	readonly multiple?: true;
	readonly negation?: Negation;
	readonly parse?: (raw: string) => unknown;
	readonly parseList?: (raw: Array<string>) => unknown;
	readonly value?: string;
}

export type ConfigRow<K extends string, V> = (K extends FlaggedConfigKey
	? { readonly cli: CliFlag<NonNullable<CliOptions[K]>> }
	: { readonly cli?: never }) & {
	readonly jest?: true;
	readonly joinsBase?: true;
	readonly schema: Type<NonNullable<V>>;
	readonly workspace?: WorkspaceResolution;
};

export interface CliOnlyRow<V> {
	readonly cli: CliFlag<V>;
	readonly workspace?: WorkspaceResolution;
}

export interface OptionRow<Key extends string = string> {
	readonly key: Key;
	readonly cli?: AnyCliFlag;
	readonly jest?: true;
	readonly joinsBase?: true;
	readonly location: OptionLocation;
	readonly projectRequired?: true;
	readonly schema?: Type;
	readonly workspace?: WorkspaceResolution;
}

interface FlagBase {
	readonly name: string;
	readonly bareValue?: string;
	readonly help: string;
	readonly section: HelpSection;
	readonly short?: string;
}

interface Negation {
	readonly name: string;
	readonly help: string;
}

type WorkspaceResolution = "cli" | "consensus" | "custom" | "defaulted" | "optional";

interface BooleanFlag extends FlagBase {
	readonly negation?: Negation;
}

type ListFlag<V> = FlagBase &
	(V extends Array<infer E>
		? string extends E
			? { readonly parseList?: never }
			: { readonly parseList: (raw: Array<string>) => V }
		: never) & { readonly multiple: true; readonly value: string };

type ValueFlag<V> = FlagBase & {
	readonly bare?: (next: string) => boolean;
	readonly value: string;
} & (string extends V ? { readonly parse?: never } : { readonly parse: (raw: string) => V });

type CliFlag<V> = [V] extends [boolean]
	? BooleanFlag
	: [V] extends [Array<unknown>]
		? ListFlag<V>
		: ValueFlag<V>;

type FlaggedConfigKey = Exclude<keyof CliOptions, CliOnlyKey>;

export function rowsOf<
	const T extends Readonly<Record<string, Except<OptionRow, "key" | "location">>>,
>(location: OptionLocation, table: T): Array<OptionRow<Extract<keyof T, string>>> {
	const rows: Array<OptionRow<Extract<keyof T, string>>> = [];
	for (const key in table) {
		rows.push({ ...table[key], key, location });
	}

	return rows;
}

export function objectDefinition(
	rows: ReadonlyArray<OptionRow>,
	isRequired: (row: OptionRow) => boolean = () => false,
): Record<string, unknown> {
	return Object.fromEntries([
		["+", "reject"],
		...rows.map((row): [string, unknown] => {
			return [isRequired(row) ? row.key : `${row.key}?`, row.schema];
		}),
	]);
}
