import { type } from "arktype";

import robloxTsAuthoredLuau from "#test/fixtures/authored-coverage/roblox-ts/authored.luau";
import robloxTsAuthoredMap from "#test/fixtures/authored-coverage/roblox-ts/authored.luau.map";
import robloxTsBranchesLuau from "#test/fixtures/authored-coverage/roblox-ts/branches.luau";
import robloxTsBranchesMap from "#test/fixtures/authored-coverage/roblox-ts/branches.luau.map";
import robloxTsErasedLuau from "#test/fixtures/authored-coverage/roblox-ts/erased.luau";
import robloxTsErasedMap from "#test/fixtures/authored-coverage/roblox-ts/erased.luau.map";
import robloxTsGetterLuau from "#test/fixtures/authored-coverage/roblox-ts/getter.luau";
import robloxTsGetterMap from "#test/fixtures/authored-coverage/roblox-ts/getter.luau.map";
import robloxTsLoweringsLuau from "#test/fixtures/authored-coverage/roblox-ts/lowerings.luau";
import robloxTsLoweringsMap from "#test/fixtures/authored-coverage/roblox-ts/lowerings.luau.map";
import robloxTsMixedChainsLuau from "#test/fixtures/authored-coverage/roblox-ts/mixed-chains.luau";
import robloxTsMixedChainsMap from "#test/fixtures/authored-coverage/roblox-ts/mixed-chains.luau.map";
import robloxTsNullishGetterLuau from "#test/fixtures/authored-coverage/roblox-ts/nullish-getter.luau";
import robloxTsNullishGetterMap from "#test/fixtures/authored-coverage/roblox-ts/nullish-getter.luau.map";
import robloxTsNullishOrChainsLuau from "#test/fixtures/authored-coverage/roblox-ts/nullish-or-chains.luau";
import robloxTsNullishOrChainsMap from "#test/fixtures/authored-coverage/roblox-ts/nullish-or-chains.luau.map";
import robloxTsRejectedLuau from "#test/fixtures/authored-coverage/roblox-ts/rejected.luau";
import robloxTsRejectedMap from "#test/fixtures/authored-coverage/roblox-ts/rejected.luau.map";
import sloptorAuthoredLuau from "#test/fixtures/authored-coverage/sloptor/authored.luau";
import sloptorAuthoredMap from "#test/fixtures/authored-coverage/sloptor/authored.luau.map";
import sloptorBranchesLuau from "#test/fixtures/authored-coverage/sloptor/branches.luau";
import sloptorBranchesMap from "#test/fixtures/authored-coverage/sloptor/branches.luau.map";
import sloptorErasedLuau from "#test/fixtures/authored-coverage/sloptor/erased.luau";
import sloptorErasedMap from "#test/fixtures/authored-coverage/sloptor/erased.luau.map";
import sloptorGetterLuau from "#test/fixtures/authored-coverage/sloptor/getter.luau";
import sloptorGetterMap from "#test/fixtures/authored-coverage/sloptor/getter.luau.map";
import sloptorLoweringsLuau from "#test/fixtures/authored-coverage/sloptor/lowerings.luau";
import sloptorLoweringsMap from "#test/fixtures/authored-coverage/sloptor/lowerings.luau.map";
import sloptorMixedChainsLuau from "#test/fixtures/authored-coverage/sloptor/mixed-chains.luau";
import sloptorMixedChainsMap from "#test/fixtures/authored-coverage/sloptor/mixed-chains.luau.map";
import sloptorNullishGetterLuau from "#test/fixtures/authored-coverage/sloptor/nullish-getter.luau";
import sloptorNullishGetterMap from "#test/fixtures/authored-coverage/sloptor/nullish-getter.luau.map";
import sloptorNullishOrChainsLuau from "#test/fixtures/authored-coverage/sloptor/nullish-or-chains.luau";
import sloptorNullishOrChainsMap from "#test/fixtures/authored-coverage/sloptor/nullish-or-chains.luau.map";
import sloptorRejectedLuau from "#test/fixtures/authored-coverage/sloptor/rejected.luau";
import sloptorRejectedMap from "#test/fixtures/authored-coverage/sloptor/rejected.luau.map";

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
		branches: compiled(robloxTsBranchesLuau, robloxTsBranchesMap),
		erased: compiled(robloxTsErasedLuau, robloxTsErasedMap),
		getter: compiled(robloxTsGetterLuau, robloxTsGetterMap),
		lowerings: compiled(robloxTsLoweringsLuau, robloxTsLoweringsMap),
		mixedChains: compiled(robloxTsMixedChainsLuau, robloxTsMixedChainsMap),
		nullishGetter: compiled(robloxTsNullishGetterLuau, robloxTsNullishGetterMap),
		nullishOrChains: compiled(robloxTsNullishOrChainsLuau, robloxTsNullishOrChainsMap),
		rejected: compiled(robloxTsRejectedLuau, robloxTsRejectedMap),
	},
	"sloptor": {
		authored: compiled(sloptorAuthoredLuau, sloptorAuthoredMap),
		branches: compiled(sloptorBranchesLuau, sloptorBranchesMap),
		erased: compiled(sloptorErasedLuau, sloptorErasedMap),
		getter: compiled(sloptorGetterLuau, sloptorGetterMap),
		lowerings: compiled(sloptorLoweringsLuau, sloptorLoweringsMap),
		mixedChains: compiled(sloptorMixedChainsLuau, sloptorMixedChainsMap),
		nullishGetter: compiled(sloptorNullishGetterLuau, sloptorNullishGetterMap),
		nullishOrChains: compiled(sloptorNullishOrChainsLuau, sloptorNullishOrChainsMap),
		rejected: compiled(sloptorRejectedLuau, sloptorRejectedMap),
	},
} satisfies Record<string, Record<string, CompiledFixture>>;
