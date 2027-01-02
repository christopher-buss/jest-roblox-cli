const BYTES_PER_KILOBYTE = 1024;
const BYTES_PER_MEGABYTE = BYTES_PER_KILOBYTE * 1024;

export function formatBytes(bytes: number): string {
	if (bytes < BYTES_PER_KILOBYTE) {
		return `${bytes.toFixed(0)} B`;
	}

	if (bytes < BYTES_PER_MEGABYTE) {
		return `${(bytes / BYTES_PER_KILOBYTE).toFixed(1)} KB`;
	}

	return `${(bytes / BYTES_PER_MEGABYTE).toFixed(1)} MB`;
}
