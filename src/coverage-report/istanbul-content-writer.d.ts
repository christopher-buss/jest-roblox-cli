import type { Buffer } from "node:buffer";

export {};

/** Adds the content writer method the upstream types omit. */
declare module "istanbul-lib-report" {
	/** Upstream types omit `write`; every content writer defines it. */
	interface ContentWriter {
		/**
		 * Writes a chunk to the report output.
		 * @param chunk - Text or bytes to write.
		 */
		write(chunk: Buffer | string): void;
	}
}
