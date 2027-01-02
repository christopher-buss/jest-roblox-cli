import { assert, vi } from "vitest";

export async function settleAsync<T>(run: Promise<T>): Promise<Error | T> {
	const settled = run.catch((err) => {
		assert(err instanceof Error);
		return err;
	});
	await vi.runAllTimersAsync();
	return settled;
}
