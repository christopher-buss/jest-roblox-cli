import { type, type Type } from "arktype";

/**
 * Worker count for local emulator backends: `"auto"`, a count, or a share of
 * the CPUs such as `"50%"`.
 */
export type WorkersMax = "auto" | `${number}%` | number;

/** Worker settings for local emulator backends. */
export interface WorkersConfig {
	/** Give each test file a fresh realm. Default `false`. */
	isolate?: boolean;
	/** Maximum worker count. Default `"auto"`. */
	max?: WorkersMax;
}

const PERCENT_PATTERN = /^[1-9]\d*%$/;
const COUNT_PATTERN = /^[1-9]\d*$/;

const workersMaxSchema: Type<WorkersMax> = type("'auto' | number.integer >= 1")
	.or(type(PERCENT_PATTERN))
	.as<WorkersMax>();

export const workersConfigSchema: Type<WorkersConfig> = type({
	"+": "reject",
	"isolate?": "boolean",
	"max?": workersMaxSchema,
});

export function resolveWorkers(
	cli: { readonly fileWorkers?: undefined | WorkersMax; readonly isolate?: boolean | undefined },
	config: undefined | WorkersConfig,
): Required<WorkersConfig> {
	return {
		isolate: cli.isolate ?? config?.isolate ?? false,
		max: cli.fileWorkers ?? config?.max ?? "auto",
	};
}

export function resolveWorkerLimit({
	cpus,
	auto = cpus,
	max,
}: {
	readonly auto?: () => number;
	readonly cpus: () => number;
	readonly max: WorkersMax;
}): number {
	if (max === "auto") {
		return auto();
	}

	if (typeof max === "number") {
		return max;
	}

	return Math.max(1, Math.floor((cpus() * Number.parseInt(max, 10)) / 100));
}

export function parseWorkersMax(raw: string): WorkersMax {
	if (raw === "auto" || isPercent(raw)) {
		return raw;
	}

	if (COUNT_PATTERN.test(raw)) {
		return Number(raw);
	}

	throw new Error(
		`Invalid --workers value "${raw}". Must be a positive integer, a percentage such as "50%", or "auto".`,
	);
}

function isPercent(raw: string): raw is `${number}%` {
	return PERCENT_PATTERN.test(raw);
}
