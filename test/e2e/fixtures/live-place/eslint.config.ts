import { halcyonLuau } from "../../../../../../eslint.shared.ts";

export default halcyonLuau({
	name: "tools/jest-roblox-cli/test/e2e/fixtures/live-place",
	ignores: ["include/**/*.lua{,u}", "out/**/*.lua{,u}", "src/**/__snapshots__/*.snap.luau"],
});
