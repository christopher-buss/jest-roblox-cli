-- Compiled with sloptor v3.0.0-beta.5
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("rbxts_include"):WaitForChild("RuntimeLib"))
local _jest_globals = TS.import(script, game:GetService("ReplicatedStorage"), "rbxts_include", "node_modules", "@rbxts", "jest-globals", "src")
local describe = _jest_globals.describe
local expect = _jest_globals.expect
local it = _jest_globals.it
describe("r-engine gap", function()
	it("reads a member r-engine does not emulate", function()
		expect(game:GetService("Stats"):GetTotalMemoryUsageMb()).toBeGreaterThan(0)
	end)
	it("catches the error from an unemulated member", function()
		local ok = pcall(function()
			return game:GetService("Stats"):GetTotalMemoryUsageMb()
		end)
		expect(ok).toBe(false)
	end)
	it("runs beside the gap", function()
		print("r-engine game log probe")
		task.wait()
		task.wait()
		expect(2 + 2).toBe(4)
	end)
end)
