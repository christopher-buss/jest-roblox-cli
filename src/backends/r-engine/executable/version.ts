export function readRengineVersion({
	minimumVersion = "0.30.0",
	printed,
	rEnginePath,
}: {
	minimumVersion?: string | undefined;
	printed: string;
	rEnginePath: string;
}): string {
	const prefix = "r-engine ";
	const line = printed.trim();
	// Stryker disable next-line StringLiteral: the version pattern refuses any text without the prefix
	const version = line.startsWith(prefix) ? line.slice(prefix.length) : "";
	// eslint-disable-next-line e18e/prefer-static-regex -- at module scope, Stryker runs its mutants against no test that reads them
	const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+]\S*)?$/.exec(version);
	if (match === null || compareVersions(match.slice(1), minimumVersion.split(".")) < 0) {
		throw new Error(
			`The r-engine backend needs r-engine ${minimumVersion} or newer, but ` +
				`"${rEnginePath} --version" printed "${line}".`,
		);
	}

	return version;
}

function compareVersions(left: ReadonlyArray<string>, right: ReadonlyArray<string>): number {
	for (const [index, part] of left.entries()) {
		const difference = Number(part) - Number(right[index]);
		if (difference !== 0) {
			return difference;
		}
	}

	return 0;
}
