-- Compiled with sloptor v3.0.0-beta.5
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("rbxts_include"):WaitForChild("RuntimeLib"))
local _jest_globals = TS.import(script, game:GetService("ReplicatedStorage"), "rbxts_include", "node_modules", "@rbxts", "jest-globals", "src")
local expect = _jest_globals.expect
local it = _jest_globals.it
it("matches its stored snapshot", function()
	expect("stored value").toMatchSnapshot()
end)
