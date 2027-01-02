import type { LuauParser } from "@isentinel/luau-ast/parser";
import { loadLuauParser } from "@isentinel/luau-ast/parser";

export const luauParser: LuauParser = loadLuauParser();
