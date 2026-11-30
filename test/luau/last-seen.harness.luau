--!nocheck

local LastSeen = __MODULE__

local function fail(message: string)
	error(message, 0)
end

local function check(condition: boolean, message: string)
	if not condition then
		fail(message)
	end
end

local function checkContains(haystack: string, needle: string, message: string)
	if string.find(haystack, needle, 1, true) == nil then
		fail(message .. ", got: " .. haystack)
	end
end

local function makeInstance(name: string, parent: any): any
	return { Name = name, Parent = parent }
end

local function makeSpecFile(name: string): any
	local root = makeInstance("game", nil)
	local replicatedStorage = makeInstance("ReplicatedStorage", root)

	return makeInstance(name, replicatedStorage)
end

local function makeClock()
	local seconds = 0

	return function()
		return seconds
	end, function(delta: number)
		seconds += delta
	end
end

local function makeCircusState()
	local eventHandlers: { any } = {}

	return {
		addEventHandler = function(handler: any)
			table.insert(eventHandlers, handler)
		end,
		dispatch = function(name: string)
			for _, handler in eventHandlers do
				handler(nil, { name = name }, {})
			end
		end,
		handlerCount = function()
			return #eventHandlers
		end,
	}
end

local CIRCUS_STATE_MODULE = { Name = "state" }

local CIRCUS_ROOT_MODULE = { Name = "JestCircus" }

local RuntimeClass = {}
RuntimeClass.__index = RuntimeClass

function RuntimeClass.new()
	return setmetatable({ internalRegistry = {} }, RuntimeClass)
end

function RuntimeClass:requireInternalModule(moduleScript: any)
	local cached = self.internalRegistry[moduleScript]
	if cached == nil then
		cached = if moduleScript == CIRCUS_ROOT_MODULE
			then { run = function() end }
			else makeCircusState()
		self.internalRegistry[moduleScript] = cached
	end

	return cached
end

function RuntimeClass:setGlobalsForRuntime(globals: any)
	self.jestGlobals = globals
end

local function armAgainst(matcherState: any, stateModule: any, now: () -> number)
	return LastSeen.arm({
		circusState = stateModule,
		getMatcherState = function()
			return matcherState
		end,
		now = now,
		runtimeClass = RuntimeClass,
	})
end

local function openTestFile(matcherState: any, filePath: any)
	local runtime = RuntimeClass.new()
	local circus = runtime:requireInternalModule(CIRCUS_STATE_MODULE)
	matcherState.testPath = filePath

	runtime:setGlobalsForRuntime({})
	return circus
end

local function runTestFile(matcherState: any, filePath: any, caseNames: { string })
	local circus = openTestFile(matcherState, filePath)
	for _, caseName in caseNames do
		matcherState.currentTestName = caseName
		circus.dispatch("test_start")
		circus.dispatch("test_done")
	end

	return circus
end

local function testRecordsTheRunningTest()
	local now, advance = makeClock()
	local matcherState: any = {}
	local watch = armAgainst(matcherState, CIRCUS_STATE_MODULE, now)

	local circus = openTestFile(matcherState, makeSpecFile("wedge.spec"))
	matcherState.currentTestName = "wedge never yields"
	circus.dispatch("test_start")
	advance(52.34)

	checkContains(
		LastSeen.describe(watch),
		'Last test seen: "wedge never yields" in ReplicatedStorage/wedge.spec (running for 52.3s)',
		"T1: the abort names the running test, its file, and how long it has run"
	)
end

local function testRecordsTheFinishedTest()
	local now, advance = makeClock()
	local matcherState: any = {}
	local watch = armAgainst(matcherState, CIRCUS_STATE_MODULE, now)

	local circus = openTestFile(matcherState, makeSpecFile("wedge.spec"))
	matcherState.currentTestName = "wedge adds"
	circus.dispatch("test_start")
	advance(4)
	circus.dispatch("test_done")
	advance(11)

	checkContains(
		LastSeen.describe(watch),
		'No test was running; the last to finish was "wedge adds" in ReplicatedStorage/wedge.spec (11.0s ago)',
		"T2: the abort names the last test to finish, timed from the boundary"
	)
end

local function testTestFunctionEndFinishesTheTest()
	local now, advance = makeClock()
	local matcherState: any = {}
	local watch = armAgainst(matcherState, CIRCUS_STATE_MODULE, now)

	local circus = openTestFile(matcherState, makeSpecFile("wedge.spec"))
	matcherState.currentTestName = "wedge adds"
	circus.dispatch("test_start")
	circus.dispatch("test_fn_start")
	advance(2)
	circus.dispatch("test_fn_success")
	advance(3)

	checkContains(
		LastSeen.describe(watch),
		'No test was running; the last to finish was "wedge adds" in ReplicatedStorage/wedge.spec (3.0s ago)',
		"T3: a returned test function ends the test, timed from the return"
	)

	circus.dispatch("test_fn_failure")
	checkContains(
		LastSeen.describe(watch),
		"No test was running",
		"T3: a thrown test function ends it too"
	)
end

local function testRepeatedBoundaryKeepsTheClock()
	local now, advance = makeClock()
	local matcherState: any = {}
	local watch = armAgainst(matcherState, CIRCUS_STATE_MODULE, now)

	local circus = openTestFile(matcherState, makeSpecFile("wedge.spec"))
	matcherState.currentTestName = "wedge adds"
	circus.dispatch("test_fn_success")
	advance(6)
	circus.dispatch("test_done")

	checkContains(
		LastSeen.describe(watch),
		"(6.0s ago)",
		"T4: the second boundary keeps the first's clock"
	)
end

local function testWedgeBetweenFilesNamesTheLastTest()
	local now, advance = makeClock()
	local matcherState: any = {}
	local watch = armAgainst(matcherState, CIRCUS_STATE_MODULE, now)

	runTestFile(matcherState, makeSpecFile("old.spec"), { "old adds" })
	advance(9)

	checkContains(
		LastSeen.describe(watch),
		'No test was running; the last to finish was "old adds" in ReplicatedStorage/old.spec (9.0s ago)',
		"T5: the abort names the last test to finish"
	)
end

local function testFileBoundaryIsIgnored()
	local now = makeClock()
	local matcherState: any = {}
	local watch = armAgainst(matcherState, CIRCUS_STATE_MODULE, now)

	runTestFile(matcherState, makeSpecFile("old.spec"), { "old adds" })
	local next = openTestFile(matcherState, makeSpecFile("new.spec"))
	next.dispatch("setup")

	checkContains(
		LastSeen.describe(watch),
		'the last to finish was "old adds" in ReplicatedStorage/old.spec',
		"T6: a file boundary moves nothing"
	)
end

local function testHandlerSwallowsErrors()
	local now = makeClock()
	local watch = LastSeen.arm({
		circusState = CIRCUS_STATE_MODULE,
		getMatcherState = function()
			error("matcher state unavailable")
		end,
		now = now,
		runtimeClass = RuntimeClass,
	})

	local circus = openTestFile({}, makeSpecFile("wedge.spec"))
	local ok = pcall(circus.dispatch, "test_start")

	check(ok, "T7: a throwing identity lookup does not propagate out of the handler")
	checkContains(
		LastSeen.describe(watch),
		"no test file reached the last-seen hook",
		"T7: and nothing is recorded"
	)
end

local function testEmptyWatchSaysSo()
	local now = makeClock()
	local watch = armAgainst({}, CIRCUS_STATE_MODULE, now)

	checkContains(
		LastSeen.describe(watch),
		"no test file reached the last-seen hook",
		"T8: an armed run no test file reached says so"
	)
	checkContains(
		LastSeen.describe(nil),
		"the run was abandoned before Jest started",
		"T8: no watch at all says the run never got that far"
	)
end

local function testInstallsInEveryTestFile()
	local now = makeClock()
	local matcherState: any = {}
	local watch = armAgainst(matcherState, CIRCUS_STATE_MODULE, now)

	local first = runTestFile(matcherState, makeSpecFile("a.spec"), { "a adds" })
	local second = runTestFile(matcherState, makeSpecFile("b.spec"), { "b adds", "b subtracts" })

	check(watch.failure == nil, "T9: the install took")
	check(first.handlerCount() == 1, "T9: one handler on the first file's list")
	check(second.handlerCount() == 1, "T9: one handler on the second file's list")
	checkContains(
		LastSeen.describe(watch),
		'the last to finish was "b subtracts" in ReplicatedStorage/b.spec',
		"T9: the last case of the last file, recorded against its own file"
	)
end

local function testArmingAgainStandsThePreviousRunDown()
	local now = makeClock()
	local matcherState: any = {}
	local first = armAgainst(matcherState, CIRCUS_STATE_MODULE, now)
	local second = armAgainst(matcherState, CIRCUS_STATE_MODULE, now)

	local circus = runTestFile(matcherState, makeSpecFile("c.spec"), { "c adds" })

	check(circus.handlerCount() == 1, "T10: only the run still armed installs a handler")
	checkContains(
		LastSeen.describe(first),
		"no test file reached the last-seen hook",
		"T10: the run that was stood down records nothing"
	)
	checkContains(
		LastSeen.describe(second),
		'the last to finish was "c adds"',
		"T10: and the run that armed after it does"
	)
end

local function testMissingAddEventHandlerIsReported()
	local now = makeClock()
	local matcherState: any = {}
	local watch = armAgainst(matcherState, CIRCUS_ROOT_MODULE, now)

	local ok = pcall(runTestFile, matcherState, makeSpecFile("d.spec"), { "d adds" })

	check(ok, "T11: the failed install does not break the test file")
	check(watch.failure ~= nil, "T11: the failure is reported on the watch")
	checkContains(
		LastSeen.describe(watch),
		"the last-seen hook failed to install",
		"T11: the abort says the hook never went on"
	)
end

local function testUnarmedWatchCarriesItsReason()
	local now = makeClock()
	local matcherState: any = {}
	local armed = armAgainst(matcherState, CIRCUS_STATE_MODULE, now)

	local watch = LastSeen.unarmed("could not resolve the jest-circus package")
	local circus = runTestFile(matcherState, makeSpecFile("e.spec"), { "e adds" })

	check(circus.handlerCount() == 0, "T12: an unarmed run installs no handler")
	checkContains(
		LastSeen.describe(armed),
		"no test file reached the last-seen hook",
		"T12: and the run it stood down records nothing"
	)
	checkContains(
		LastSeen.describe(watch),
		"could not resolve the jest-circus package",
		"T12: the abort carries the reason the hook never armed"
	)
end

testRecordsTheRunningTest()
testRecordsTheFinishedTest()
testTestFunctionEndFinishesTheTest()
testRepeatedBoundaryKeepsTheClock()
testWedgeBetweenFilesNamesTheLastTest()
testFileBoundaryIsIgnored()
testHandlerSwallowsErrors()
testEmptyWatchSaysSo()
testInstallsInEveryTestFile()
testArmingAgainStandsThePreviousRunDown()
testMissingAddEventHandlerIsReported()
testUnarmedWatchCarriesItsReason()

print("ALL OK")
