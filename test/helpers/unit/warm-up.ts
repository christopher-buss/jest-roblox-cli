export function warmUp(warm: () => unknown): () => Promise<void> {
	return async () => {
		for (let round = 0; round < 3; round++) {
			await warm();
		}
	};
}

export function loadCallerSourceMaps(): string {
	const error = new Error("source map warm-up");
	return error.stack ?? "";
}
