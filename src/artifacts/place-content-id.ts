import { hashString } from "../file-system/hash.ts";

export interface PlaceCoveringSet {
	files: HashedFiles;
	nonInstrumentedFiles: HashedFiles;
}

type HashedFiles = Record<string, { sourceHash: string }>;

export function computePlaceContentId({ files, nonInstrumentedFiles }: PlaceCoveringSet): string {
	const lines = [...digestLines("f", files), ...digestLines("n", nonInstrumentedFiles)];
	return hashString(lines.sort().join("\0"));
}

function digestLines(kind: string, records: HashedFiles): Array<string> {
	return Object.entries(records).map(([key, record]) => `${kind}\0${key}\0${record.sourceHash}`);
}
