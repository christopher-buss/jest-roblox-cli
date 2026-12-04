export const SUPPORTED_LUTE_MAJOR = 1;

const VERSION_PATTERN = /^v?(\d+)\.\d+\.\d+(?:-[\w.]+)?$/;

export function isSupportedLuteVersion(printed: string): boolean {
	const match = VERSION_PATTERN.exec(printed.slice(printed.lastIndexOf(" ") + 1));
	return match !== null && Number(match[1]) === SUPPORTED_LUTE_MAJOR;
}
