import type { ConfigInput } from "../define-config.ts";

type ConfigRecord = Record<PropertyKey, unknown>;

/**
 * Merges two configs into a new one, like `mergeConfig` from `vitest/config`.
 * A `null` or `undefined` override keeps the default. Arrays join with the
 * defaults first; when only one side is an array, the other side's value joins
 * it as one item. A merger function on either side is replaced by the
 * override, not joined. Plain objects merge recursively, and any other override
 * value replaces the default. Getters are copied, not called, so a lazy value
 * such as `get backend()` is still read only when the CLI reads the config. A
 * getter on either side is replaced, not merged, by the other side's value.
 * @param defaults - The base config.
 * @param overrides - The config whose values win.
 * @returns A new config; neither input is changed.
 */
export function mergeConfig(defaults: ConfigInput, overrides: ConfigInput): ConfigInput {
	return mergeRecords(defaults, overrides);
}

function toArray(value: unknown): ReadonlyArray<unknown> {
	return Array.isArray(value) ? value : [value];
}

function mergeValues(base: unknown, override: unknown): unknown {
	if (
		base === undefined ||
		base === null ||
		typeof base === "function" ||
		typeof override === "function"
	) {
		return override;
	}

	if (Array.isArray(base) || Array.isArray(override)) {
		return [...toArray(base), ...toArray(override)];
	}

	if (typeof base === "object" && typeof override === "object" && override !== null) {
		return mergeRecords(base, override);
	}

	return override;
}

function mergeRecords(defaults: object, overrides: object): ConfigRecord {
	const merged: ConfigRecord = {};
	Object.defineProperties(merged, Object.getOwnPropertyDescriptors(defaults));

	const overrideDescriptors = Object.entries(Object.getOwnPropertyDescriptors(overrides));
	for (const [key, override] of overrideDescriptors) {
		if (!("value" in override)) {
			Object.defineProperty(merged, key, override);
			continue;
		}

		if (override.value === undefined || override.value === null) {
			continue;
		}

		const base = Object.getOwnPropertyDescriptor(defaults, key);
		const baseValue: unknown = base !== undefined && "value" in base ? base.value : undefined;
		Object.defineProperty(merged, key, {
			configurable: true,
			enumerable: true,
			value: mergeValues(baseValue, override.value),
			writable: true,
		});
	}

	return merged;
}
