export interface FileLocation {
	end: { column: number; line: number };
	start: { column: number; line: number };
}

export interface CoverageMapFile {
	authored?: {
		branches: Record<
			string,
			{
				construct: string;
				location: FileLocation;
				locations: Array<FileLocation>;
				type: string;
			}
		>;
		functions: Record<string, { location: FileLocation; name: string }>;
		statements: Record<string, { construct: string; location: FileLocation }>;
	};
	branchMap?: Record<string, { locations: Array<FileLocation>; type: string }>;
	functionMap?: Record<string, { location: FileLocation; name: string }>;
	statementMap: Record<string, FileLocation>;
}

export function createCoverageMap(
	statementMap: CoverageMapFile["statementMap"],
	{
		branchMap,
		functionMap,
	}: {
		branchMap?: CoverageMapFile["branchMap"];
		functionMap?: CoverageMapFile["functionMap"];
	} = {},
): CoverageMapFile {
	let coverageMap: CoverageMapFile = { statementMap };
	if (functionMap !== undefined) {
		coverageMap = { ...coverageMap, functionMap };
	}

	if (branchMap !== undefined) {
		coverageMap = { ...coverageMap, branchMap };
	}

	return coverageMap;
}

export function span(line: number, startColumn: number, endColumn: number): FileLocation {
	return { end: { column: endColumn, line }, start: { column: startColumn, line } };
}
