interface RaceLimits {
	readonly signal?: AbortSignal;
	readonly timeout?: { readonly error: () => Error; readonly ms: number };
}

export async function raceLimitsAsync<T>(
	work: Promise<T>,
	{ signal, timeout }: RaceLimits,
): Promise<T> {
	const stopped = Promise.withResolvers<never>();
	function onAbort(): void {
		stopped.reject(signal?.reason);
	}

	const timer =
		timeout === undefined
			? undefined
			: setTimeout(() => {
					stopped.reject(timeout.error());
				}, timeout.ms);
	signal?.addEventListener("abort", onAbort);
	if (signal?.aborted === true) {
		onAbort();
	}

	try {
		return await Promise.race([stopped.promise, work]);
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener("abort", onAbort);
	}
}

export async function settlesWithinAsync(work: Promise<unknown>, ms: number): Promise<boolean> {
	let timer: NodeJS.Timeout | undefined;
	const expired = new Promise<boolean>((resolve) => {
		timer = setTimeout(resolve, ms, false);
	});
	try {
		return await Promise.race([work.then(() => true).catch(() => true), expired]);
	} finally {
		clearTimeout(timer);
	}
}
