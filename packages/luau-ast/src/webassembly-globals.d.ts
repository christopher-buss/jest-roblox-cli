/**
 * The slice of the WebAssembly JS API wasm-runtime.ts uses. Node provides the
 * global at runtime, but `@types/node` leaves the types to `lib.dom`, which
 * this Node-only package deliberately does not load.
 */
declare namespace WebAssembly {
	/** An instantiated module. */
	interface Instance {
		/** The functions and memory the module exports. */
		readonly exports: Record<string, unknown>;
	}

	/** A module's linear memory. */
	interface Memory {
		/** The current backing store; it changes when memory grows. */
		readonly buffer: ArrayBuffer;
	}

	/** A compiled module, ready to instantiate. */
	interface Module {
		/** Keeps a module from matching another structural type. */
		readonly __brand: "WebAssemblyModule";
	}

	/** Instantiates a compiled module with its imports, synchronously. */
	const Instance: new (
		module: Module,
		imports: Record<string, Record<string, unknown>>,
	) => Instance;
	/** Creates a linear memory. */
	const Memory: new (descriptor: {
		/** The starting size in 64 KiB pages. */
		initial: number;
	}) => Memory;
	/** Compiles module bytes, synchronously. */
	const Module: new (bytes: Uint8Array) => Module;
}
