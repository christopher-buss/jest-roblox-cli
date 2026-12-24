--!nonstrict
-- The spec fills the placeholder globals before the script runs.

const markers = {}
const game = {
	GetService = function()
		return {
			JSONEncode = function(_self, fields)
				table.insert(markers, fields)
				return ""
			end,
		}
	end,
}
const printResult = print
const function print() end

const dispatcher = {
	onTestFileResult = function(_self, _test, result)
		return result
	end,
}
const dispatcherModule = {
	IsA = function(_self, className)
		return className == "ModuleScript"
	end,
}
const core = {
	FindFirstChild = function(_self, name)
		assert(name == "ReporterDispatcher")
		return dispatcherModule
	end,
}
local runFile
local runnerStops = 0
const function require(target)
	if target == "./circus-file-runner" then
		return {
			arm = function(_jest, install, startFile, endFile)
				local handleEvent
				install(function(handler)
					handleEvent = handler
				end)
				runFile = function()
					const root = { children = {}, hooks = {} }
					const test = { name = "waits", parent = root, type = "test" }
					table.insert(root.children, test)
					startFile("suite")
					handleEvent(nil, { name = "run_start" }, { rootDescribeBlock = root })
					handleEvent(nil, { name = "test_start", test = test })
					handleEvent(nil, { name = "test_done", test = test })
					endFile()
				end

				return function()
					runnerStops += 1
				end
			end,
		}
	end

	if target == "./instance-resolver" then
		return {}
	end

	if target == dispatcherModule then
		return { default = dispatcher }
	end

	error(`unstubbed require: {tostring(target)}`, 0)
end

const RengineTestProgress = __MODULE__

const function checkRun(clock, firstSample)
	table.clear(markers)
	const stop = RengineTestProgress.arm(
		{ core = core },
		{ hostElapsedSeconds = clock, prefix = "progress" }
	)
	runFile()
	const result = { perfStats = { runtime = 5000 }, testResults = { { duration = 5000 } } }
	dispatcher:onTestFileResult({ script = { Name = "suite", Parent = game } }, result, {})
	stop()

	assert(#markers == 5)
	assert(markers[1][1] == "file-start" and markers[1][3] == firstSample)
	assert(markers[2][1] == "test-start" and #markers[2] == 3)
	assert(markers[3][1] == "test-end" and #markers[3] == 2)
	assert(markers[4][1] == "file-end" and #markers[4] == 1)
	assert(markers[5][1] == "file-result")
	const file = markers[5][2]
	assert(file.testFilePath == "suite" and file.hostMs == nil)
	assert(file.perfStats.runtime == 5000)
	assert(file.testResults[1].duration == 5000 and file.testResults[1].hostMs == nil)
end

checkRun(nil, nil)

local reads = 0
checkRun(function()
	reads += 1
	if reads > 1 then
		error("clock unavailable")
	end

	return 12
end, 12)
assert(reads == 2)

runnerStops = 0
const armed, cause = pcall(RengineTestProgress.arm, {}, { prefix = "progress" })
assert(not armed and cause == "could not find Jest's jest-core module")
assert(runnerStops == 1)

printResult("ALL OK")
