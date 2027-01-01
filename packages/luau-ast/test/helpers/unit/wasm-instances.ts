import { fromAny } from "@total-typescript/shoehorn";

import { type Mock, type MockInstance, vi } from "vitest";

type WasmFunction = (...args: Array<number>) => number;

interface WasmInstances {
	readonly fault: Mock<() => void>;
	readonly instantiate: MockInstance<typeof WebAssembly.Instance>;
}

export function watchWasmInstances(name: string): WasmInstances {
	const original = WebAssembly.Instance;
	const fault = vi.fn<() => void>();
	const instantiate = vi.spyOn(WebAssembly, "Instance").mockImplementation(
		class implements WebAssembly.Instance {
			public readonly exports: Record<string, unknown>;

			constructor(...args: ConstructorParameters<typeof original>) {
				const { exports } = Reflect.construct(original, args);
				const run: WasmFunction = fromAny(exports[name]);
				this.exports = {
					...exports,
					[name]: (...values: Array<number>) => {
						fault();
						return run(...values);
					},
				};
			}
		},
	);
	return { fault, instantiate };
}
