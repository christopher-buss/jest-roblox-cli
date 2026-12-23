import { type Type, type } from "arktype";

export type SnapshotWrites = Record<string, string>;

export interface RunnerFields {
	abandon?: unknown;
	captureInstalled?: unknown;
	code?: unknown;
	coverage?: JSONValue;
	hookCauses?: Array<string>;
	perTestCoverage?: unknown;
	phase?: unknown;
	setup?: unknown;
	snapshotWrites?: unknown;
	timing?: unknown;
}

export const runnerFieldsSchema: Type<RunnerFields> = type({
	"abandon?": "unknown",
	"captureInstalled?": "unknown",
	"code?": "unknown",
	"coverage?": type("unknown").as<JSONValue>(),
	"hookCauses?": "string[]",
	"perTestCoverage?": "unknown",
	"phase?": "unknown",
	"setup?": "unknown",
	"snapshotWrites?": "unknown",
	"timing?": "unknown",
});
