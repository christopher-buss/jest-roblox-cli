--!nocheck
const function check(condition: boolean, message: string)
	if not condition then
		error(message, 0)
	end
end

const function makeInstance(name: string, children: { [string]: unknown }?)
	return {
		Name = name,
		FindFirstChild = function(_self, child: string)
			return if children then children[child] else nil
		end,
	}
end

const function makeRegistry(entries: { [unknown]: unknown })
	return {
		get = function(_self, key)
			return entries[key]
		end,
		clear = function(_self)
			table.clear(entries)
		end,
	}
end

const CircusTypes = makeInstance("types")
const CircusModule =
	makeInstance("JestCircus", { circus = makeInstance("circus", { types = CircusTypes }) })
const JestModule = makeInstance("Jest")

local current

const function makeJest()
	const jest = { teardowns = {} }
	jest.runtimeModule = makeInstance("JestRuntime")
	jest.packages = { JestCircus = CircusModule, JestRuntime = jest.runtimeModule }
	jest.runtimeClass = {
		teardown = function(self, ...)
			self._internalModuleRegistry:clear()
			table.insert(jest.teardowns, { self = self, argumentCount = select("#", ...) })
			return "torn down"
		end,
	}
	current = jest
	return jest
end

const function require(target)
	if target == "./instance-resolver" then
		return {
			findSiblingPackage = function(_jestModule, name: string)
				return current.packages[name]
			end,
			findCircusModule = function(circusPackage, name: string)
				const circus = circusPackage:FindFirstChild("circus")
				return if circus then circus:FindFirstChild(name) else nil
			end,
		}
	end

	if target == current.runtimeModule then
		return current.runtimeClass
	end

	error(`unstubbed require: {tostring(target)}`, 0)
end

const fakeGlobals = {}

const CircusStateRelease = __MODULE__

const function makeRuntime(entries)
	return { _internalModuleRegistry = makeRegistry(entries) }
end

do
	const jest = makeJest()
	CircusStateRelease.patch(JestModule)

	const stateSymbol = newproxy()
	const otherSymbol = newproxy()
	fakeGlobals[stateSymbol] = { rootDescribeBlock = {} }
	fakeGlobals[otherSymbol] = true
	const runtime = makeRuntime({ [CircusTypes] = { exports = { STATE_SYM = stateSymbol } } })

	const result = jest.runtimeClass.teardown(runtime, 1, 2)

	check(fakeGlobals[stateSymbol] == nil, "T1: the file's circus state is released")
	check(fakeGlobals[otherSymbol] == true, "T1: other globals stay")
	check(result == "torn down", "T1: Jest's teardown result passes through")
	check(
		#jest.teardowns == 1 and jest.teardowns[1].self == runtime,
		"T1: Jest's teardown runs once"
	)
	check(jest.teardowns[1].argumentCount == 2, "T1: Jest's teardown gets its arguments")
	fakeGlobals[otherSymbol] = nil
end

do
	const jest = makeJest()
	CircusStateRelease.patch(JestModule)
	const symbol = newproxy()
	fakeGlobals[symbol] = true

	jest.runtimeClass.teardown(makeRuntime({}))

	check(fakeGlobals[symbol] == true, "T2: globals stay when circus never loaded")
	check(#jest.teardowns == 1, "T2: Jest's teardown still runs")
	fakeGlobals[symbol] = nil
end

do
	const jest = makeJest()
	CircusStateRelease.patch(JestModule)
	const wrapped = jest.runtimeClass.teardown

	CircusStateRelease.patch(JestModule)

	check(jest.runtimeClass.teardown == wrapped, "T3: a second patch keeps the one wrapper")
end

do
	const jest = makeJest()
	jest.packages.JestCircus = nil
	const original = jest.runtimeClass.teardown

	CircusStateRelease.patch(JestModule)

	check(jest.runtimeClass.teardown == original, "T4: no circus leaves teardown alone")
end

do
	const jest = makeJest()
	CircusStateRelease.patch(JestModule)
	const runtime = makeRuntime({ [CircusTypes] = { exports = {} } })

	const success, failure = pcall(jest.runtimeClass.teardown, runtime)

	check(not success, "T5: a circus/types without STATE_SYM fails the teardown")
	check(
		string.find(tostring(failure), "STATE_SYM", 1, true) ~= nil,
		"T5: the failure names STATE_SYM"
	)
end

print("ALL OK")
