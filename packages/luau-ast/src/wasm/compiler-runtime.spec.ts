import { describe, it, vi } from "vitest";

import { createCompilerWasmRuntime } from "./compiler-runtime.ts";

function compilerExports() {
	const compile = vi.fn<(...args: Array<number>) => number>(() => 512);
	const initialize = vi.fn<() => void>();
	const exports = Object.fromEntries<readonly [string, unknown]>([
		["_initialize", initialize],
		["compile_with_statistics", compile],
		["free", () => {}],
		["free_result", () => {}],
		["malloc", () => 16],
		["memory", new WebAssembly.Memory({ initial: 1 })],
	]);
	return { compile, exports, initialize };
}

describe(createCompilerWasmRuntime, () => {
	it.for(["_initialize", "compile_with_statistics", "free", "free_result", "malloc", "memory"])(
		"should reject an invalid %s export",
		(key, { expect }) => {
			expect.assertions(1);

			const { exports } = compilerExports();
			exports[key] = undefined;

			expect(() => createCompilerWasmRuntime(() => exports)).toThrow(
				"compiler wasm must export the wrapper surface",
			);
		},
	);

	it.for([false, true])(
		"should pass explicit compiler settings and listing flag %s",
		(bytecodeText, { expect }) => {
			expect.assertions(2);

			const { compile, exports, initialize } = compilerExports();
			const runtime = createCompilerWasmRuntime(() => exports);

			runtime.compileWithStatistics({
				bytecodeText,
				debugLevel: 2,
				optimizationLevel: 1,
				source: "∞",
			});

			expect(initialize).toHaveBeenCalledExactlyOnceWith();
			expect(compile).toHaveBeenCalledExactlyOnceWith(16, 3, 1, 2, Number(bytecodeText));
		},
	);

	it("should load a new backend after a compile throws", ({ expect }) => {
		expect.assertions(3);

		const { compile, exports, initialize } = compilerExports();
		const instantiate = vi.fn<() => typeof exports>(() => exports);
		const runtime = createCompilerWasmRuntime(instantiate);
		const request = { bytecodeText: false, debugLevel: 0, optimizationLevel: 0, source: "" };
		compile.mockThrowOnce(new RangeError("Maximum call stack size exceeded"));

		expect(() => runtime.compileWithStatistics(request)).toThrow(
			"Maximum call stack size exceeded",
		);

		runtime.compileWithStatistics(request);
		runtime.compileWithStatistics(request);

		expect(instantiate).toHaveBeenCalledTimes(2);
		expect(initialize).toHaveBeenCalledTimes(2);
	});

	it("should return compiler payloads across repeated calls", ({ expect }) => {
		expect.assertions(2);

		const runtime = createCompilerWasmRuntime();
		const request = {
			bytecodeText: true,
			debugLevel: 2,
			optimizationLevel: 1,
			source: "return 1",
		};
		const first = runtime.compileWithStatistics(request);

		expect(first).toContain('"ok":true');
		expect(runtime.compileWithStatistics(request)).toBe(first);
	});

	it("should report compiler errors in the wrapper payload", ({ expect }) => {
		expect.assertions(1);

		const runtime = createCompilerWasmRuntime();

		expect(
			runtime.compileWithStatistics({
				bytecodeText: false,
				debugLevel: 0,
				optimizationLevel: 0,
				source: "local =",
			}),
		).toContain('"ok":false');
	});
});
