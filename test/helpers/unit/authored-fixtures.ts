import { type } from "arktype";

import robloxTsAuthoredLuau from "#test/fixtures/authored-coverage/roblox-ts/authored.luau";
import robloxTsAuthoredMap from "#test/fixtures/authored-coverage/roblox-ts/authored.luau.map";
import robloxTsErasedLuau from "#test/fixtures/authored-coverage/roblox-ts/erased.luau";
import robloxTsErasedMap from "#test/fixtures/authored-coverage/roblox-ts/erased.luau.map";
import sloptorAuthoredLuau from "#test/fixtures/authored-coverage/sloptor/authored.luau";
import sloptorAuthoredMap from "#test/fixtures/authored-coverage/sloptor/authored.luau.map";
import sloptorErasedLuau from "#test/fixtures/authored-coverage/sloptor/erased.luau";
import sloptorErasedMap from "#test/fixtures/authored-coverage/sloptor/erased.luau.map";

export interface CompiledFixture {
	readonly luau: string;
	readonly map: string;
	readonly source: string;
}

const embeddedSource = type("string.json.parse").to({ sourcesContent: ["string"] });

function compiled(luau: string, map: string): CompiledFixture {
	return { luau, map, source: embeddedSource.assert(map).sourcesContent[0] };
}

export const AUTHORED_FIXTURES = {
	"roblox-ts": {
		authored: compiled(robloxTsAuthoredLuau, robloxTsAuthoredMap),
		erased: compiled(robloxTsErasedLuau, robloxTsErasedMap),
	},
	"sloptor": {
		authored: compiled(sloptorAuthoredLuau, sloptorAuthoredMap),
		erased: compiled(sloptorErasedLuau, sloptorErasedMap),
	},
} satisfies Record<string, Record<string, CompiledFixture>>;
