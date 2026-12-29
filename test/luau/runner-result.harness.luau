--!nonstrict
-- The spec fills the placeholder globals before the script runs.

const _G = {}

const function fail(message: string)
	error(message, 0)
end

const function check(condition: boolean, message: string)
	if not condition then
		fail(message)
	end
end

const function makeInstance(name: string, children: { [string]: unknown }?)
	const instance = { Name = name, children = children or {} }

	function instance:FindFirstChild(childName: string)
		return self.children[childName]
	end

	function instance:IsA(className: string)
		return className == "ModuleScript"
	end

	return instance
end

const CircusStateModule = makeInstance("state")
const CircusModule =
	makeInstance("JestCircus", { circus = makeInstance("circus", { state = CircusStateModule }) })
const ExpectModule = makeInstance("Expect")
const RuntimeModule = makeInstance("JestRuntime")
const PACKAGES = { circus = CircusModule, expect = ExpectModule, runtime = RuntimeModule }
const NO_PACKAGES = {}
const NO_CIRCUS = "could not find Jest's jest-circus module"

local notedMessages: { string } = {}
local schedulingArmedWith = nil
local schedulingFailure = nil
local schedulingStops = 0
local waited = 0
const task = {
	cancel = coroutine.close,
	wait = function()
		waited += 1
	end,
}
local armedWith: { [string]: unknown }? = nil
local lastSeenArmedWith: { [string]: unknown }? = nil
local lastSeenArmThrows = false
local disarms = 0
local nextInstallation: { failure: string?, records: { unknown } }? = nil

const stubs = {
	["./cooperative-scheduler"] = {
		arm = function(options)
			schedulingArmedWith = options
			local active = true
			return function()
				if not active then
					return nil
				end

				active = false
				schedulingStops += 1
				return schedulingFailure
			end
		end,
	},
	["./instance-resolver"] = {
		findCircusModule = function(circusPackage, name: string)
			const circus = circusPackage:FindFirstChild("circus")
			return if circus then circus:FindFirstChild(name) else nil
		end,
	},
	["./per-test-coverage"] = {
		arm = function(options: { [string]: unknown })
			armedWith = options
			nextInstallation = nextInstallation or { failure = nil, records = {} }
			return nextInstallation
		end,
		disarm = function()
			disarms += 1
		end,
	},
	["./last-seen"] = {
		arm = function(options: { [string]: unknown })
			if lastSeenArmThrows then
				error("JestRuntime exposes no setGlobalsForRuntime", 0)
			end

			lastSeenArmedWith = options
			return { failure = nil, now = options.now, sighting = nil }
		end,
		describe = function(watch: { failure: string? }?)
			return `described:{tostring(if watch then watch.failure else "no watch")}`
		end,
		unarmed = function(failure: string)
			return { failure = failure, now = os.clock, sighting = nil }
		end,
	},
	["./game-output-capture"] = {
		note = function(message: string)
			table.insert(notedMessages, message)
		end,
	},
}

const function require(target: unknown)
	if target == CircusModule then
		return { getState = function() end, resetState = function() end, run = function() end }
	end

	if target == CircusStateModule then
		return { addEventHandler = function() end }
	end

	if target == RuntimeModule then
		return { setGlobalsForRuntime = function() end }
	end

	const stub = stubs[target]
	check(stub ~= nil, `unstubbed require: {tostring(target)}`)
	return stub
end

const function warn()
	fail("the result builder must not degrade attribution to a warning")
end

const RunnerResult = __MODULE__

const JEST_RESULT = { numPassedTests = 3, success = true }

const function reset()
	schedulingArmedWith = nil
	schedulingFailure = nil
	schedulingStops = 0
	waited = 0
	_G.__jest_roblox_cov = nil
	armedWith = nil
	lastSeenArmedWith = nil
	lastSeenArmThrows = false
	disarms = 0
	nextInstallation = nil
	notedMessages = {}
end

const function testBareRunHasNoRunnerKey()
	reset()
	const payload = RunnerResult.build(JEST_RESULT, {})

	check(payload.success == true, "T1: the payload reports success")
	check(payload.value == JEST_RESULT, "T1: Jest's own result travels untouched")
	check(payload.runner == nil, "T1: no dimensions means no runner key")
end

const function testLastSeenArmsAgainstThisRunsJest()
	reset()
	const watch = RunnerResult.beginLastSeen(PACKAGES)

	check(watch.failure == nil, "T1b: a resolvable jest arms the record")
	check(lastSeenArmedWith ~= nil, "T1b: the hook is armed")
	check(lastSeenArmedWith.circusState == CircusStateModule, "T1b: circus/state is the target")
	check(lastSeenArmedWith.runtimeClass ~= nil, "T1b: the runtime class to patch is handed over")
	check(typeof(lastSeenArmedWith.now()) == "number", "T1b: and a clock to time the record with")
end

const function testUnresolvableJestStillWatches()
	reset()
	const watch = RunnerResult.beginLastSeen(NO_PACKAGES)

	check(lastSeenArmedWith == nil, "T1c: nothing is armed")
	check(watch ~= nil, "T1c: the run still gets a record to read")
	check(watch.failure == NO_CIRCUS, "T1c: carrying the plain cause of why it will name no test")
end

const function testAThrowingArmStillWatches()
	reset()
	lastSeenArmThrows = true
	const ok, watch = pcall(RunnerResult.beginLastSeen, PACKAGES)

	check(ok, "T1d: a throwing arm does not fail the run")
	check(
		string.find(tostring(watch.failure), "setGlobalsForRuntime", 1, true) ~= nil,
		"T1d: the throw is carried as the reason instead"
	)
end

const function testAbandonNoteIsFiledAndReturned()
	reset()
	const note = RunnerResult.noteAbandon({ failure = "nothing armed" })

	check(note == "described:nothing armed", `T1e: the record describes the run, got {note}`)
	check(#notedMessages == 1, "T1e: filed once")
	check(notedMessages[1] == note, "T1e: under the capture the run still owns")
	check(
		RunnerResult.noteAbandon(nil) == "described:no watch",
		"T1e: a run abandoned before it armed a record still says so"
	)
end

const function testCoverageAttachesTheSink()
	reset()
	const state = RunnerResult.beginCoverage(PACKAGES, { coverage = true })
	const armed = state.hits
	_G.__jest_roblox_cov = { ["Foo/later"] = { 1 } }
	const payload = RunnerResult.build(JEST_RESULT, { coverage = state })

	check(payload.runner ~= nil, "T2: coverage populates the runner key")
	check(armed ~= nil, "T2: the run arms a sink")
	check(payload.runner.coverage["Foo/later"] == nil, "T2: the sink this run armed is attached")
	check(next(payload.runner.coverage) == nil, "T2: an untouched sink stays empty")
end

const function testCoverageOffAttachesNothing()
	reset()
	_G.__jest_roblox_cov = { ["Foo/bar"] = { 1 } }
	const state = RunnerResult.beginCoverage(PACKAGES, { coverage = false })
	const payload = RunnerResult.build(JEST_RESULT, { coverage = state })

	check(state.hits == nil, "T3: the state holds no sink")
	check(payload.runner == nil, "T3: coverage off attaches nothing")
	check(_G.__jest_roblox_cov["Foo/bar"] ~= nil, "T3: coverage off leaves the sink alone")
end

const function testBeginCoverageResetsTheSink()
	reset()
	RunnerResult.beginCoverage(PACKAGES, { coverage = true })

	check(next(_G.__jest_roblox_cov) == nil, "T4: a fresh sink starts empty")
end

const function testBeginCoverageZeroesLoadedFiles()
	reset()
	const statements = { 3, 0 }
	const branches = { { 1, 4 } }
	_G.__jest_roblox_cov = { ["Foo/bar"] = { b = branches, f = { 2 }, s = statements } }
	const state = RunnerResult.beginCoverage(PACKAGES, { coverage = true })
	const hits = state.hits :: { [string]: { b: { { number } }, f: { number }, s: { number } } }
	const entry = hits["Foo/bar"]

	check(entry ~= nil, "T4b: a file loaded before the run stays in the sink")
	check(entry.s == statements, "T4b: its cached module still writes into the sink")
	check(statements[1] == 0 and statements[2] == 0, "T4b: statement hits reset")
	check(entry.f[1] == 0, "T4b: function hits reset")
	check(branches[1][1] == 0 and branches[1][2] == 0, "T4b: branch hits reset")
end

const function testBuildOmitsFilesThisRunDidNotHit()
	reset()
	_G.__jest_roblox_cov = {
		["Foo/stale"] = { b = { { 2, 0 } }, f = { 1 }, s = { 5 } },
		["Foo/cached"] = { b = {}, f = { 1 }, s = { 3, 1 } },
	}
	const state = RunnerResult.beginCoverage(PACKAGES, { coverage = true })
	const hits = state.hits :: { [string]: { s: { number } } }
	hits["Foo/cached"].s[2] = 1
	hits["Foo/new"] = { s = { 0 } }
	const payload = RunnerResult.build(JEST_RESULT, { coverage = state })
	const coverage = payload.runner.coverage

	check(coverage["Foo/stale"] == nil, "T4c: a file loaded before the run and not hit is omitted")
	check(coverage["Foo/cached"] ~= nil, "T4c: a file loaded before the run and hit is kept")
	check(coverage["Foo/new"] ~= nil, "T4c: a file loaded during the run is kept")
	check(hits["Foo/stale"] ~= nil, "T4c: the sink keeps the omitted file for later runs")
end

const function testPerTestCoverageAttaches()
	reset()
	nextInstallation = {
		failure = nil,
		records = { { delta = {}, testCaseId = "adds", testFilePath = "Foo/bar.spec" } },
	}
	const state = RunnerResult.beginCoverage(PACKAGES, { coverage = true, perTest = true })
	const payload = RunnerResult.build(JEST_RESULT, { coverage = state })

	check(armedWith ~= nil, "T5: the hook is armed")
	check(armedWith.getCoverage() == _G.__jest_roblox_cov, "T5: the hook reads the sink")
	check(armedWith.runtimeClass ~= nil, "T5: the runtime class to patch is handed over")
	check(
		payload.runner.perTestCoverage == nextInstallation.records,
		"T5: the records are attached"
	)
end

const function testPerTestCoverageResolvesCircusState()
	reset()
	RunnerResult.beginCoverage(PACKAGES, { coverage = true, perTest = true })

	check(armedWith ~= nil, "T5b: the hook is armed")
	check(armedWith.circusState == CircusStateModule, "T5b: circus/state is the target module")
	check(
		require(CircusModule).addEventHandler == nil,
		"T5b: the fixture mirrors the package root, which has no addEventHandler"
	)
	check(
		typeof(require(armedWith.circusState).addEventHandler) == "function",
		"T5b: the resolved module is the one that has it"
	)
end

const function testPerTestCoverageAbsentCases()
	reset()
	RunnerResult.beginCoverage(PACKAGES, { coverage = true })
	check(armedWith == nil, "T6: coverage alone does not arm the hook")
	check(disarms == 1, "T6: a run without attribution disarms the standing patch")

	reset()
	const state = RunnerResult.beginCoverage(PACKAGES, { coverage = true, perTest = true })
	const payload = RunnerResult.build(JEST_RESULT, { coverage = state })

	check(armedWith ~= nil, "T6: the hook is armed")
	check(payload.runner.perTestCoverage == nil, "T6: no records means no field")
end

const function testUnresolvableJestFailsTheRun()
	reset()
	const ok, err =
		pcall(RunnerResult.beginCoverage, NO_PACKAGES, { coverage = true, perTest = true })

	check(not ok, "T7: unresolvable attribution fails the run")
	check(
		err == `Per-test coverage attribution failed: {NO_CIRCUS}`,
		`T7: naming the missing package, got {tostring(err)}`
	)
end

const function testFailedInstallFailsTheRun()
	reset()
	nextInstallation = { failure = "attempt to call a nil value", records = {} }
	const state = RunnerResult.beginCoverage(PACKAGES, { coverage = true, perTest = true })
	const ok, err = pcall(RunnerResult.build, JEST_RESULT, { coverage = state })

	check(not ok, "T7b: a failed install fails the run")
	check(
		string.find(tostring(err), "attempt to call a nil value") ~= nil,
		"T7b: the cause travels with the failure"
	)
end

const function testSetupSeconds()
	reset()
	const timed = RunnerResult.build(JEST_RESULT, { setupSeconds = 0.25 })
	const untimed = RunnerResult.build(JEST_RESULT, { setupSeconds = 0 })

	check(timed.runner.setup == 0.25, "T8: measured setup time is reported")
	check(untimed.runner == nil, "T8: zero setup time is not reported")
end

const function testSnapshotWrites()
	reset()
	const writes = { ["Foo/__snapshots__/bar.snap"] = "exports[[a]] = [[b]]" }
	const wrote = RunnerResult.build(JEST_RESULT, { snapshotWrites = writes })
	const wroteNothing = RunnerResult.build(JEST_RESULT, { snapshotWrites = {} })

	check(wrote.runner.snapshotWrites == writes, "T9: the writes are attached")
	check(wroteNothing.runner == nil, "T9: an empty write set is not attached")
end

const function testTiming()
	reset()
	const phases = { jestRunCLI = 1.5, total = 2 }
	const timed = RunnerResult.build(JEST_RESULT, { timing = phases })
	const untimed = RunnerResult.build(JEST_RESULT, { timing = nil })

	check(timed.runner.timing == phases, "T10: the phase table is attached as given")
	check(untimed.runner == nil, "T10: no timing means no runner key")
end

const function testFailureEnvelope()
	reset()
	const payload = RunnerResult.fail("boom")

	check(payload.success == false, "T11: the payload reports failure")
	check(payload.err == "boom", "T11: the cause travels as given")
	check(payload.value == nil, "T11: a failure carries no result")
	check(payload.runner == nil, "T11: no dimensions means no runner key")
end

const function hasCycle(value: unknown, ancestors: { [unknown]: true }): boolean
	if type(value) ~= "table" then
		return false
	end

	if ancestors[value] then
		return true
	end

	ancestors[value] = true
	for _, child in next, value do
		if hasCycle(child, ancestors) then
			return true
		end
	end

	ancestors[value] = nil
	return false
end

const function testCyclicFailureStaysEncodable()
	reset()
	const class = {}
	class.__index = class
	const shared = { name = "shared" }
	const failed = {
		failureDetails = { { matcherResult = { expected = class, pass = false } } },
		failureMessages = { "expect(received).toBe(expected)" },
		status = "failed",
		pair = { shared, shared },
	}
	const result = { success = false, testResults = { { testResults = { failed } } } }
	const payload = RunnerResult.build(result, {})

	check(not hasCycle(payload.value, {}), "T21: the payload holds no cycle to stop its encode")
	const test = payload.value.testResults[1].testResults[1]
	check(test.status == "failed", "T21: the test still reads as failed")
	check(
		test.failureMessages[1] == "expect(received).toBe(expected)",
		"T21: with its failure messages"
	)
	const expected = test.failureDetails[1].matcherResult.expected
	check(expected.__index == "[Circular]", "T21: the back-reference becomes a marker")
	check(
		test.pair[1].name == "shared" and test.pair[2].name == "shared",
		"T21: a shared table is no cycle"
	)
	check(class.__index == class, "T21: Jest's own result is left as it was")
end

const function reportedActual(actual: unknown)
	const failed = {
		failureDetails = { { matcherResult = { actual = actual } } },
		status = "failed",
	}
	const payload = RunnerResult.build({ testResults = { { testResults = { failed } } } }, {})
	return payload.value.testResults[1].testResults[1].failureDetails[1].matcherResult.actual
end

const function countEntries(value: { [unknown]: unknown }): number
	local count = 0
	for _ in next, value do
		count += 1
	end

	return count
end

const function testUnencodableKeysStayEncodable()
	reset()
	const owner = {}
	const received = {
		byFlag = { [true] = "yes" },
		byOwner = { [owner] = { count = 1 } },
		label = "hold",
	}
	const actual = reportedActual(received)
	check(countEntries(actual.byFlag) == 1, "T24: no boolean key is left")
	check(actual.byFlag["[boolean]"] == "yes", "T24: a boolean key names its type")
	check(countEntries(actual.byOwner) == 1, "T24: no table key is left")
	check(actual.byOwner["[table]"].count == 1, "T24: a table key names its type")
	check(actual.label == "hold", "T24: a string key stays")
	check(received.byOwner[owner].count == 1, "T24: Jest's own result is left as it was")

	const crowded = reportedActual({ [{}] = "first", [{}] = "second", [{}] = "third" })
	check(countEntries(crowded) == 1, "T24: keys of one type share one entry")
	check(crowded["[table]"] == "[Multiple]", "T24: and no order picks the value it shows")

	const list = reportedActual({ "one", "two", [owner] = "three" })
	check(list[1] == "one" and list[2] == "two", "T24: array entries stay")
	check(list["[table]"] == "three", "T24: beside a replaced key")
end

const function testAbandonReason()
	reset()
	const payload = RunnerResult.fail("Timed out after 5s, aborting tests", {
		abandon = "timeout",
	})

	check(payload.success == false, "T12: an abandoned run is a failure")
	check(payload.runner ~= nil, "T12: the abandon reason populates the runner key")
	check(payload.runner.abandon == "timeout", "T12: and it names the budget")
	check(payload.err ~= nil, "T12: the abandon message travels as the cause")
end

const function testFailureWithoutAbandon()
	reset()
	const payload = RunnerResult.fail("boom", {})

	check(payload.runner == nil, "T13: an empty dimension set attaches nothing")
end

const function testPhaseAndCaptureState()
	reset()
	const payload = RunnerResult.fail("Exited with code: 1", {
		captureInstalled = false,
		phase = "run",
	})

	check(payload.runner.phase == "run", "T14: the phase reaches the wire")
	check(payload.runner.captureInstalled == false, "T14: so does a tap that never went on")
	check(payload.runner.abandon == nil, "T14: a run nothing abandoned names no reason")
end

const function testEachDimensionRidesAlone()
	reset()
	const phaseOnly = RunnerResult.fail("boom", { phase = "staging" })
	const captureOnly = RunnerResult.fail("boom", { captureInstalled = true })

	check(phaseOnly.runner.captureInstalled == nil, "T15: a phase alone answers nothing else")
	check(captureOnly.runner.phase == nil, "T15: a capture state alone names no phase")
end

const function testSchedulingLifecycleAndFailures()
	reset()
	const stop = RunnerResult.beginScheduling(PACKAGES)
	check(schedulingArmedWith.circusState == CircusStateModule, "scheduler uses this run's circus")
	check(
		typeof(schedulingArmedWith.runtimeClass.setGlobalsForRuntime) == "function",
		"scheduler uses this run's runtime"
	)
	check(schedulingArmedWith.now == os.clock, "scheduler uses the real elapsed clock")
	schedulingArmedWith.yield()
	check(waited == 1, "scheduler yields to the engine")
	check(schedulingArmedWith.cancel == task.cancel, "scheduler owns engine wait cancellation")
	check(stop() == nil and stop() == nil, "successful stop reports nothing")
	check(schedulingStops == 1 and #notedMessages == 0, "successful stop is silent and idempotent")

	reset()
	const ok, err = pcall(RunnerResult.beginScheduling, NO_PACKAGES)
	check(not ok and err == NO_CIRCUS, "unavailable scheduling raises the plain cause")
	check(#notedMessages == 0, "nothing goes to Game Output")

	reset()
	schedulingFailure = "circus registry rejected the handler"
	check(
		RunnerResult.beginScheduling(PACKAGES)() == schedulingFailure,
		"per-file installation failure is reported by the stop"
	)
end

const function testCausesReachTheRunnerKey()
	reset()
	const causes = { NO_CIRCUS }

	const payload = RunnerResult.build(JEST_RESULT, { hookCauses = causes })
	check(payload.runner.hookCauses == causes, "T23: the causes reach the runner key")
	check(
		RunnerResult.build(JEST_RESULT, { hookCauses = {} }).runner == nil,
		"T23: a run whose hooks all armed carries no causes"
	)

	const failed = RunnerResult.fail("boom", { hookCauses = causes })
	check(failed.runner.hookCauses == causes, "T23: a failed run carries its causes too")
	check(
		RunnerResult.fail("boom", { hookCauses = {} }).runner == nil,
		"T23: and a failed run whose hooks all armed carries none"
	)
end

testSchedulingLifecycleAndFailures()
testCausesReachTheRunnerKey()
testBareRunHasNoRunnerKey()
testLastSeenArmsAgainstThisRunsJest()
testUnresolvableJestStillWatches()
testAThrowingArmStillWatches()
testAbandonNoteIsFiledAndReturned()
testCoverageAttachesTheSink()
testCoverageOffAttachesNothing()
testBeginCoverageResetsTheSink()
testBeginCoverageZeroesLoadedFiles()
testBuildOmitsFilesThisRunDidNotHit()
testPerTestCoverageAttaches()
testPerTestCoverageResolvesCircusState()
testPerTestCoverageAbsentCases()
testUnresolvableJestFailsTheRun()
testFailedInstallFailsTheRun()
testSetupSeconds()
testSnapshotWrites()
testTiming()
testFailureEnvelope()
testAbandonReason()
testFailureWithoutAbandon()
testPhaseAndCaptureState()
testEachDimensionRidesAlone()
testCyclicFailureStaysEncodable()
testUnencodableKeysStayEncodable()

print("ALL OK")
