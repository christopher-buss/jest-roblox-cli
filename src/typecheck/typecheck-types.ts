export interface TypeTestDiagnostic {
	code: string;
	column: number;
	filePath: string;
	line: number;
	message: string;
	stopsCheck?: true;
}

export type RawErrorsMap = Map<string, Array<TypeTestDiagnostic>>;

export interface RawTestDefinition {
	name: string;
	end: number;
	mode?: "skip" | "todo";
	start: number;
	type: "suite" | "test";
}

export type TestMode = Pick<RawTestDefinition, "mode">;

export interface TestCallee extends TestMode {
	name: string;
}

export interface TestDefinition extends RawTestDefinition {
	ancestorNames: Array<string>;
}

export interface CollectedFile {
	definitions: Array<TestDefinition>;
	locations: Map<string, number>;
	resolve: (diagnostics: Array<TypeTestDiagnostic>) => Array<TypeTestDiagnostic>;
}
