import { describe, expect, it } from "@rbxts/jest-globals";

describe("r-engine gap", () => {
	it("reads a member r-engine does not emulate", () => {
		expect(game.GetService("Stats").GetTotalMemoryUsageMb()).toBeGreaterThan(0);
	});

	it("catches the error from an unemulated member", () => {
		const [ok] = pcall(() => game.GetService("Stats").GetTotalMemoryUsageMb());
		expect(ok).toBe(false);
	});

	it("runs beside the gap", () => {
		print("r-engine game log probe");
		task.wait();
		task.wait();
		expect(2 + 2).toBe(4);
	});
});
