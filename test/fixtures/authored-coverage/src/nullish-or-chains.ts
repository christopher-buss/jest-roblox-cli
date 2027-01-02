interface Settings {
	readonly size: number;
}

interface Failure {
	readonly code: number;
}

interface Source {
	readonly failure?: Failure;
}

const DEFAULT_SETTINGS: Settings = { size: 1 };

export function pair(settings?: Settings) {
	return settings ?? DEFAULT_SETTINGS;
}

export function triple(scene: Source, visuals: Source, effects: Source) {
	return scene.failure ?? visuals.failure ?? effects.failure;
}

export function ifTest(settings?: Settings, fallback?: Settings) {
	if (settings ?? fallback) {
		return 1;
	}

	return 0;
}

export class Holder {
	public failure?: Failure;

	public constructor(private readonly fallback: Source) {}

	public assign(scene: Source) {
		this.failure ??= scene.failure ?? this.fallback.failure;
		return this.failure;
	}
}

export function iterate(items?: Array<number>) {
	let total = 0;
	for (const item of items ?? []) {
		total += item;
	}

	return total;
}

export function argument(settings?: Settings) {
	return tostring((settings ?? DEFAULT_SETTINGS).size);
}

export function guards(flag?: boolean) {
	return flag ?? true;
}

export function mixed(first?: Settings, second?: boolean, third?: Settings) {
	return first ?? second ?? third;
}

interface Options {
	readonly scale?: number;
	readonly size?: number;
}

export function destructure(options?: Options) {
	const { scale = 2, size } = options ?? {};
	return (size ?? 0) + scale;
}

export function destructureOr(options?: Options) {
	const { scale = 3 } = options || {};
	return scale;
}
