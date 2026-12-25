import { precompile } from "@ark/aot/unplugin";

import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

// Not in `vitest.config.ts`: Nx imports that file for each project graph, and
// `precompile.vite()` reads the manifest of every package the project reaches.
export default defineConfig({
	plugins: [precompile.vite({ cwd: resolve(import.meta.dirname, "../..") })],
});
