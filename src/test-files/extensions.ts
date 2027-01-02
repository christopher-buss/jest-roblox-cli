const TS_OR_LUAU_EXTENSION = /\.(tsx?|luau?)$/;
const TS_SOURCE_EXTENSION = /\.tsx?$/;

export function isTsSource(filePath: string): boolean {
	return TS_SOURCE_EXTENSION.test(filePath);
}

export function stripTsExtension(pattern: string): string {
	return pattern.replace(TS_OR_LUAU_EXTENSION, "");
}
