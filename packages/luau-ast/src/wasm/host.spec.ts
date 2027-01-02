import { fromAny } from "@total-typescript/shoehorn";

import { Buffer } from "node:buffer";
import { describe, it, vi } from "vitest";

import type { WasmHeap } from "./host.ts";
import { callWasm, instantiateWasm, replaceAfterThrow } from "./host.ts";

const WASM_HEADER = [0, 97, 115, 109, 1, 0, 0, 0];

function makeHeap() {
	const allocated: Array<number> = [];
	const freed: Array<number> = [];
	const memory = { buffer: new ArrayBuffer(65536) };
	const bytes = new Uint8Array(memory.buffer);
	bytes.fill(255);
	const heap = {
		free: (pointer) => {
			freed.push(pointer);
		},

		free_result: (pointer) => {
			freed.push(pointer);
		},
		malloc: (size) => {
			allocated.push(size);
			return 16;
		},
		memory,
	} satisfies WasmHeap;
	return { allocated, freed, heap, memory };
}

function wasmSection(id: number, payload: Array<number>): Array<number> {
	return [id, payload.length, ...payload];
}

function wasmName(value: string): Array<number> {
	return [value.length, ...Buffer.from(value)];
}

describe("host", () => {
	describe(callWasm, () => {
		it("should transfer UTF-8 source and release result and source allocations", ({
			expect,
		}) => {
			expect.assertions(5);

			const { allocated, freed, heap, memory } = makeHeap();
			let received: Array<number> = [];
			let coordinates: Array<number> = [];
			const payload = callWasm(heap, {
				run: (pointer, length) => {
					coordinates = [pointer, length];
					const bytes = new Uint8Array(memory.buffer);
					received = [...bytes.subarray(pointer, pointer + length + 1)];
					bytes.set([111, 107, 0], 64);
					return 64;
				},
				source: "é",
			});

			expect(coordinates).toStrictEqual([16, 2]);
			expect(allocated).toStrictEqual([3]);
			expect(received).toStrictEqual([195, 169, 0]);
			expect(freed).toStrictEqual([64, 16]);
			expect(payload).toBe("ok");
		});

		it("should decode the result after the wrapper grows memory", ({ expect }) => {
			expect.assertions(1);

			const { heap, memory } = makeHeap();
			const payload = callWasm(heap, {
				run: () => {
					memory.buffer = new ArrayBuffer(131072);
					const bytes = new Uint8Array(memory.buffer);
					bytes.set([110, 101, 119, 0], 65536);
					return 65536;
				},
				source: "",
			});

			expect(payload).toBe("new");
		});
	});

	describe(replaceAfterThrow, () => {
		it("should give each call that follows a return the same instance", ({ expect }) => {
			expect.assertions(2);

			const load = vi.fn<() => object>(() => ({}));
			const use = replaceAfterThrow(load);
			const first = use((instance) => instance);

			expect(use((instance) => instance)).toBe(first);
			expect(load).toHaveBeenCalledOnce();
		});

		it("should load the first instance before a call", ({ expect }) => {
			expect.assertions(1);

			const load = vi.fn<() => object>(() => ({}));
			replaceAfterThrow(load);

			expect(load).toHaveBeenCalledOnce();
		});

		it("should pass the error of a call on and give later calls one new instance", ({
			expect,
		}) => {
			expect.assertions(4);

			const load = vi.fn<() => object>(() => ({}));
			const use = replaceAfterThrow(load);
			const damaged = use((instance) => instance);

			expect(() => {
				use(() => {
					throw new RangeError("Maximum call stack size exceeded");
				});
			}).toThrow(new RangeError("Maximum call stack size exceeded"));

			const replacement = use((instance) => instance);

			expect(replacement).not.toBe(damaged);
			expect(use((instance) => instance)).toBe(replacement);
			expect(load).toHaveBeenCalledTimes(2);
		});
	});

	describe(instantiateWasm, () => {
		it("should initialize a module supplied as base64 bytes", ({ expect }) => {
			expect.assertions(1);

			const bytes = Buffer.from(WASM_HEADER);

			expect(Object.keys(instantiateWasm(bytes.toString("base64")))).toStrictEqual([]);
		});

		it("should compile each module once and give every call its own instance", ({ expect }) => {
			expect.assertions(3);

			const base64 = Buffer.from([
				...WASM_HEADER,
				...wasmSection(5, [1, 0, 1]),
				...wasmSection(7, [1, ...wasmName("mem"), 2, 0]),
			]).toString("base64");
			const compile = vi.spyOn(WebAssembly, "Module");
			const first = instantiateWasm(base64);
			const second = instantiateWasm(base64);

			expect(compile).toHaveBeenCalledOnce();
			expect(first["mem"]).toBeInstanceOf(WebAssembly.Memory);
			expect(second["mem"]).not.toBe(first["mem"]);
		});
	});

	describe("emscripten host imports", () => {
		it("should accept the memory-growth notification without retaining heap views", ({
			expect,
		}) => {
			expect.assertions(1);

			const bytes = Buffer.from([
				...WASM_HEADER,
				...wasmSection(1, [1, 96, 0, 0]),
				...wasmSection(2, [
					1,
					...wasmName("env"),
					...wasmName("emscripten_notify_memory_growth"),
					0,
					0,
				]),
				...wasmSection(7, [1, ...wasmName("notify"), 0, 0]),
			]);
			const exports = instantiateWasm(bytes.toString("base64"));
			const notify: () => unknown = fromAny(exports["notify"]);

			expect(notify()).toBeUndefined();
		});
	});
});
