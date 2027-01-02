import { Buffer } from "node:buffer";

export interface WasmHeap {
	free: (pointer: number) => void;
	// eslint-disable-next-line flawless/naming-convention -- C ABI symbol shared by both wrappers.
	free_result: (pointer: number) => void;
	malloc: (size: number) => number;
	memory: WebAssembly.Memory;
}

/** @external Emscripten's host environment import contract. */
interface EmscriptenEnvironment {
	emscripten_notify_memory_growth: () => void;
}

interface WasmCall {
	run: (sourcePointer: number, sourceLength: number) => number;
	source: string;
}

const compiledModules = new Map<string, WebAssembly.Module>();
const decoder = new TextDecoder();
const encoder = new TextEncoder();

export type WasmModuleExports = Readonly<Record<string, unknown>>;

export function instantiateWasm(base64: string): WasmModuleExports {
	const module = compileWasm(base64);
	const instance = new WebAssembly.Instance(module, {
		env: {
			emscripten_notify_memory_growth: () => {
				// Calls recreate heap views after allocation and execution.
			},
		} satisfies EmscriptenEnvironment,
	});
	return instance.exports;
}

export function replaceAfterThrow<Instance>(
	load: () => Instance,
): <Result>(call: (instance: Instance) => Result) => Result {
	let idle: Instance | undefined = load();
	return (call) => {
		const instance = idle ?? load();
		idle = undefined;
		const result = call(instance);
		idle = instance;
		return result;
	};
}

export function callWasm(heap: WasmHeap, { run, source }: WasmCall): string {
	const bytes = encoder.encode(source);
	const sourcePointer = heap.malloc(bytes.length + 1);
	// malloc and the wrapper may grow memory, invalidating any earlier views.
	const input = new Uint8Array(heap.memory.buffer);
	input.set(bytes, sourcePointer);
	input[sourcePointer + bytes.length] = 0;

	const resultPointer = run(sourcePointer, bytes.length);
	const output = new Uint8Array(heap.memory.buffer);
	const end = output.indexOf(0, resultPointer);
	const payload = decoder.decode(output.subarray(resultPointer, end));
	heap.free_result(resultPointer);
	heap.free(sourcePointer);
	return payload;
}

function compileWasm(base64: string): WebAssembly.Module {
	let module = compiledModules.get(base64);
	if (module === undefined) {
		module = new WebAssembly.Module(Buffer.from(base64, "base64"));
		compiledModules.set(base64, module);
	}

	return module;
}
