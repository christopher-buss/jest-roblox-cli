import process from "node:process";

interface ColumnsSource {
	columns?: number;
}

export function getTerminalWidth(stream: ColumnsSource = process.stdout): number {
	return readStreamColumns(stream) ?? 80;
}

export function readTerminalColumns({
	environment = process.env,
	stream = process.stdout,
}: {
	readonly environment?: NodeJS.ProcessEnv;
	readonly stream?: ColumnsSource;
} = {}): number | undefined {
	const parsed = Number(environment["COLUMNS"]);
	return (
		readStreamColumns(stream) ?? (Number.isFinite(parsed) && parsed > 0 ? parsed : undefined)
	);
}

function readStreamColumns(stream: ColumnsSource): number | undefined {
	return stream.columns !== undefined && stream.columns > 0 ? stream.columns : undefined;
}
