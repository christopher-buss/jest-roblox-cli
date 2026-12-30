interface InstrumentationSkipInput {
	excluded: ReadonlySet<string>;
	skipFiles: ReadonlySet<string> | undefined;
}

export function buildInstrumentationSkipFiles({
	excluded,
	skipFiles,
}: InstrumentationSkipInput): Set<string> | undefined {
	return skipFiles === undefined && excluded.size === 0
		? undefined
		: new Set([...(skipFiles ?? []), ...excluded]);
}
