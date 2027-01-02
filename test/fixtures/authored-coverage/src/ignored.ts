export function ignored(value: number, fallback: () => number) {
	// cov ignore next
	const skipped = value > 0 ? 1 : 2;
	// cov ignore else
	if (value > 1) {
		return skipped;
	} else {
		return fallback();
	}
}
