import {
	LEAST_UPPER_BOUND,
	originalPositionFor,
	sourceContentFor,
	TraceMap,
} from "@jridgewell/trace-mapping";

import type { FileSystem } from "../file-system/file-system.ts";

export interface V3Mapper {
	getSourceContent: (luauPath: string, source: string) => null | string | undefined;
	mapFromSourceMap: (position: {
		column?: number | undefined;
		line: number;
		luauPath: string;
	}) => MappedPosition | undefined;
	mapLineStart: (luauPath: string, luauLine: number) => MappedPosition | undefined;
}

interface MappedPosition {
	column: null | number;
	line: null | number;
	source: null | string;
}

export function createV3Mapper(fileSystem: FileSystem): V3Mapper {
	const getTraceMap = createTraceMapReader(fileSystem);

	return {
		getSourceContent(luauPath, source) {
			const traced = getTraceMap(luauPath);
			return traced === undefined ? undefined : sourceContentFor(traced, source);
		},
		mapFromSourceMap({ column = 0, line, luauPath }) {
			const traced = getTraceMap(luauPath);
			if (traced === undefined) {
				return;
			}

			const result = originalPositionFor(traced, { column, line });
			return result.line === null ? undefined : result;
		},
		mapLineStart(luauPath, luauLine) {
			const traced = getTraceMap(luauPath);
			if (traced === undefined) {
				return;
			}

			const result = originalPositionFor(traced, {
				bias: LEAST_UPPER_BOUND,
				column: 0,
				line: luauLine,
			});
			return result.line === null ? undefined : result;
		},
	};
}

function createTraceMapReader(fileSystem: FileSystem): (luauPath: string) => TraceMap | undefined {
	const mapCache = new Map<string, TraceMap>();

	return function getTraceMap(luauPath) {
		let traced = mapCache.get(luauPath);
		if (traced !== undefined) {
			return traced;
		}

		const mapPath = `${luauPath}.map`;
		if (!fileSystem.existsSync(mapPath)) {
			return;
		}

		const raw = fileSystem.readFileSync(mapPath, "utf-8");
		traced = new TraceMap(raw);
		mapCache.set(luauPath, traced);
		return traced;
	};
}
