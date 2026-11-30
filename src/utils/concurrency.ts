export interface MapWithLimitOptions<T, R> {
	readonly func: (item: T, index: number) => Promise<R>;
	readonly items: ReadonlyArray<T>;
	readonly limit: number;
}

export async function mapWithLimitAsync<T, R>({
	func,
	items,
	limit,
}: MapWithLimitOptions<T, R>): Promise<Array<R>> {
	const results: Array<R> = [];
	let next = 0;

	async function drainAsync(): Promise<void> {
		for (let index = next; index < items.length; index = next) {
			next = index + 1;
			// oxlint-disable-next-line typescript/no-non-null-assertion -- index is below items.length
			results[index] = await func(items[index]!, index);
		}
	}

	const workers = Math.min(Math.max(limit, 1), items.length);
	await Promise.all(Array.from({ length: workers }, async () => drainAsync()));
	return results;
}
