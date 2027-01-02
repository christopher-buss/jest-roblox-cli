import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import { loadLuauCompiler } from "#src/compiler.ts";
import { loadLuauParser } from "#src/parser.ts";

const parser = loadLuauParser();
parser.parse("local x = { a = 1 }\nreturn function(y) return x.a + y end");
parser.parseCst({ fileName: "warm.luau", source: "local x = { a = 1 }\nreturn x.a" });
loadLuauCompiler().compile("local x = 1\nreturn x", { debugLevel: 1, optimizationLevel: 2 });
createMemoryFileSystem({ "/warm.luau": "return 1" }).fileSystem.readFileSync("/warm.luau", "utf8");
