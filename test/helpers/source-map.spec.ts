import { originalPositionFor, TraceMap } from "@jridgewell/trace-mapping";

import { describe, it } from "vitest";

import { buildSourceMap } from "./source-map.ts";

describe(buildSourceMap, () => {
	it("should round-trip a segment through the encoder and the tracer", ({ expect }) => {
		expect.assertions(2);

		const map = buildSourceMap({
			file: "out.luau",
			segments: [
				{ generatedColumn: 0, generatedLine: 1, sourceColumn: 0, sourceLine: 1 },
				{ generatedColumn: 4, generatedLine: 2, sourceColumn: 2, sourceLine: 7 },
			],
			source: "../src/input.ts",
		});
		const traced = new TraceMap(map);

		expect(originalPositionFor(traced, { column: 0, line: 1 })).toMatchObject({
			line: 1,
			source: "../src/input.ts",
		});
		expect(originalPositionFor(traced, { column: 4, line: 2 })).toMatchObject({
			column: 2,
			line: 7,
		});
	});
});
