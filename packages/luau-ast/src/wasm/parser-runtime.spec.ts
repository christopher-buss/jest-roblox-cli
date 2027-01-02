import { describe, it, vi } from "vitest";

import { createWasmRuntime, DEFECT_MARKER } from "./parser-runtime.ts";

function parserExports() {
	const initialize = vi.fn<() => void>();
	const malloc = vi.fn<() => number>(() => 0);
	const exports = Object.fromEntries<readonly [string, unknown]>([
		["_initialize", initialize],
		["free", () => {}],
		["free_result", () => {}],
		["inject_cst_fault", () => {}],
		["malloc", malloc],
		["memory", new WebAssembly.Memory({ initial: 1 })],
		["parse_to_cst_json", () => 0],
		["parse_to_json", () => 0],
	]);
	return { exports, initialize, malloc };
}

describe(createWasmRuntime, () => {
	it("should return a guarded serializer fault and recover on the next call", ({ expect }) => {
		expect.assertions(2);

		const runtime = createWasmRuntime();
		runtime.injectCstFault();

		expect(runtime.parseToCstJson("local x = 1")).toBe(
			`${DEFECT_MARKER}cst writer: close without a matching open`,
		);
		expect(runtime.parseToCstJson("local x = 1")).toStartWith("{");
	});

	it.for([
		"_initialize",
		"free",
		"free_result",
		"inject_cst_fault",
		"malloc",
		"memory",
		"parse_to_cst_json",
		"parse_to_json",
	])("should reject an invalid %s export", (key, { expect }) => {
		expect.assertions(1);

		const { exports } = parserExports();
		exports[key] = undefined;

		expect(() => createWasmRuntime(() => exports)).toThrow(
			"wasm module must export the wrapper surface",
		);
	});

	it("should return AST payloads across repeated calls", ({ expect }) => {
		expect.assertions(3);

		const runtime = createWasmRuntime();

		expect(runtime.parseToJson("return 3")).toContain('"value":3');
		expect(runtime.parseToJson("local =")).toStartWith("\u0001");
		expect(runtime.parseToJson("return 4")).toContain('"value":4');
	});

	it.for(["parseToCstJson", "parseToJson"] as const)(
		"should load a new backend after %s throws",
		(method, { expect }) => {
			expect.assertions(3);

			const { exports, initialize, malloc } = parserExports();
			const instantiate = vi.fn<() => typeof exports>(() => exports);
			const runtime = createWasmRuntime(instantiate);
			malloc.mockThrowOnce(new RangeError("Maximum call stack size exceeded"));

			expect(() => runtime[method]("return 1")).toThrow("Maximum call stack size exceeded");

			runtime[method]("return 1");
			runtime.injectCstFault();

			expect(instantiate).toHaveBeenCalledTimes(2);
			expect(initialize).toHaveBeenCalledTimes(2);
		},
	);

	it("should initialize an injected backend once", ({ expect }) => {
		expect.assertions(1);

		const { exports, initialize } = parserExports();
		createWasmRuntime(() => exports);

		expect(initialize).toHaveBeenCalledExactlyOnceWith();
	});
});
