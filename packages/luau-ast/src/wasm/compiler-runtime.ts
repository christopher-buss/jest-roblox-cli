import assert from "node:assert/strict";

import { luauCompilerWasmBase64 } from "./compiler-embedded.ts";
import type { WasmModuleExports } from "./host.ts";
import { callWasm, instantiateWasm, replaceAfterThrow } from "./host.ts";

/** The raw JSON surface exposed by the compiler wrapper. */
export interface CompilerWasmRuntime {
	/** Compile source and return the wrapper JSON payload. */
	compileWithStatistics: (request: CompilerWasmRequest) => string;
}

/** The source and numeric settings passed to the compiler wrapper. */
interface CompilerWasmRequest {
	/** The optional bytecode listing with compiler remarks. */
	bytecodeText: boolean;
	/** The amount of debug information retained in the bytecode. */
	debugLevel: number;
	/** The optimization setting passed to the compiler. */
	optimizationLevel: number;
	/** The Luau source passed to the backend. */
	source: string;
}

/** @external */
interface CompilerWasmExports {
	_initialize: () => void;
	compile_with_statistics: (
		sourcePointer: number,
		sourceLength: number,
		optimizationLevel: number,
		debugLevel: number,
		bytecodeText: number,
	) => number;
	free: (pointer: number) => void;
	free_result: (pointer: number) => void;
	malloc: (size: number) => number;
	memory: WebAssembly.Memory;
}

export function createCompilerWasmRuntime(
	instantiate: typeof instantiateWasm = instantiateWasm,
): CompilerWasmRuntime {
	const use = replaceAfterThrow((): CompilerWasmExports => {
		const exports = instantiate(luauCompilerWasmBase64);
		assert(isCompilerWasmExports(exports), "compiler wasm must export the wrapper surface");
		exports._initialize();
		return exports;
	});

	return {
		compileWithStatistics(request) {
			return use((wasm) => callCompiler(wasm, request));
		},
	};
}

function isCompilerWasmExports(
	value: WasmModuleExports,
): value is CompilerWasmExports & WasmModuleExports {
	return (
		typeof value["_initialize"] === "function" &&
		typeof value["compile_with_statistics"] === "function" &&
		typeof value["free"] === "function" &&
		typeof value["free_result"] === "function" &&
		typeof value["malloc"] === "function" &&
		value["memory"] instanceof WebAssembly.Memory
	);
}

function callCompiler(
	wasm: CompilerWasmExports,
	{ bytecodeText, debugLevel, optimizationLevel, source }: CompilerWasmRequest,
): string {
	return callWasm(wasm, {
		run: (sourcePointer, sourceLength) => {
			return wasm.compile_with_statistics(
				sourcePointer,
				sourceLength,
				optimizationLevel,
				debugLevel,
				bytecodeText ? 1 : 0,
			);
		},
		source,
	});
}
