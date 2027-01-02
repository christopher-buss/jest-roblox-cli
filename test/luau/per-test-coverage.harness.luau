--!nonstrict
-- The spec fills the placeholder globals before the script runs.

const PerTestCoverage = __MODULE__

const function fail(message: string)
	error(message, 0)
end

const function check(condition: boolean, message: string)
	if not condition then
		fail(message)
	end
end

const function contains(list: { number }, value: number): boolean
	for _, element in list do
		if element == value then
			return true
		end
	end

	return false
end

type FakeInstance = { Name: string, Parent: FakeInstance? }
type Event = { name: string }
type Handler = (unknown, Event, {}?) -> ()
type MatcherState = { currentTestName: string?, testPath: FakeInstance? }
type Coverage = { [string]: { s: { number } } }
type Module = { Name: string }

const function makeInstance(name: string, parent: FakeInstance?): FakeInstance
	return { Name = name, Parent = parent }
end

const function makeFakeFile(): FakeInstance
	const root = makeInstance("game", nil)
	const replicatedStorage = makeInstance("ReplicatedStorage", root)
	const folder = makeInstance("Foo", replicatedStorage)

	return makeInstance("bar.spec", folder)
end

const function makeDispatcher()
	local handler: Handler
	const function addEventHandler(registered: Handler)
		handler = registered
	end

	const function dispatch(event: Event)
		handler(nil, event)
	end

	return addEventHandler, dispatch
end

const function testRecordsCoverage()
	const addEventHandler, dispatch = makeDispatcher()
	const state = { currentTestName = "Foo > adds", testPath = makeFakeFile() }
	const cov = {}
	const installation = { failure = nil, records = {} }
	PerTestCoverage.install(addEventHandler, function()
		return state
	end, function()
		return cov
	end, installation)
	const records = installation.records

	dispatch({ name = "test_start", test = "T1" })
	cov["out/m.luau"] = { s = { 1 } }
	dispatch({ name = "test_done", test = "T1" })

	check(#records == 1, "T1: one record produced")
	check(
		records[1].testFilePath == "ReplicatedStorage/Foo/bar.spec",
		"T1: service-rooted file path"
	)
	check(records[1].testCaseId == "Foo > adds", "T1: full test name")
	check(contains(records[1].delta["out/m.luau"].s, 1), "T1: statement 1 attributed")
end

const function testRecordsEmptyTest()
	const addEventHandler, dispatch = makeDispatcher()
	const state = { currentTestName = "Foo > noop", testPath = makeFakeFile() }
	const cov = { ["out/m.luau"] = { s = { 1 } } }
	const installation = { failure = nil, records = {} }
	PerTestCoverage.install(addEventHandler, function()
		return state
	end, function()
		return cov
	end, installation)
	const records = installation.records

	dispatch({ name = "test_start", test = "T2" })
	dispatch({ name = "test_done", test = "T2" })

	check(#records == 1, "T2: a record for a test that covered nothing")
	check(records[1].testCaseId == "Foo > noop", "T2: full test name")
	check(next(records[1].delta) == nil, "T2: empty delta")
end

const function testSequentialTests()
	const addEventHandler, dispatch = makeDispatcher()
	const state = { currentTestName = "first", testPath = makeFakeFile() }
	const cov = { ["out/m.luau"] = { s = { 0 } } }
	const installation = { failure = nil, records = {} }
	PerTestCoverage.install(addEventHandler, function()
		return state
	end, function()
		return cov
	end, installation)
	const records = installation.records

	dispatch({ name = "test_start", test = "first" })
	cov["out/m.luau"].s[1] = 1
	dispatch({ name = "test_done", test = "first" })

	state.currentTestName = "second"
	dispatch({ name = "test_start", test = "second" })
	cov["out/m.luau"].s[1] = 2
	dispatch({ name = "test_done", test = "second" })

	check(#records == 2, "T3: a record per test")
	check(records[1].testCaseId == "first", "T3: first test recorded")
	check(records[2].testCaseId == "second", "T3: second test recorded")
end

const function testHandlerRecordsErrors()
	const addEventHandler, dispatch = makeDispatcher()
	const cov = {}
	const installation = { failure = nil, records = {} }
	PerTestCoverage.install(addEventHandler, function()
		error("matcher state unavailable")
	end, function()
		return cov
	end, installation)
	const records = installation.records

	dispatch({ name = "test_start", test = "T4" })
	cov["out/m.luau"] = { s = { 1 } }
	const ok = pcall(dispatch, { name = "test_done", test = "T4" })

	check(ok, "T4: a throwing identity lookup must not propagate out of the handler")
	check(#records == 0, "T4: nothing recorded when the identity is unavailable")
	check(
		string.find(installation.failure or "", "matcher state unavailable", 1, true) ~= nil,
		"T4: the handler failure is recorded on the installation"
	)

	installation.failure = "first"
	dispatch({ name = "test_start", test = "T4 again" })
	cov["out/m.luau"] = { s = { 2 } }
	dispatch({ name = "test_done", test = "T4 again" })
	check(installation.failure == "first", "T4: the first failure is kept")
end

const function testFailingTestStillRecordsItsDelta()
	const addEventHandler, dispatch = makeDispatcher()
	const state = { currentTestName = "Foo > fails", testPath = makeFakeFile() }
	const cov = {}
	const installation = { failure = nil, records = {} }
	PerTestCoverage.install(addEventHandler, function()
		return state
	end, function()
		return cov
	end, installation)
	const records = installation.records

	dispatch({ name = "test_start", test = { errors = {} } })
	cov["out/m.luau"] = { s = { 1 } }
	dispatch({ name = "test_done", test = { errors = { "expected 1 to be 2" } } })

	check(#records == 1, "T9: a failing test still records its delta")
	check(contains(records[1].delta["out/m.luau"].s, 1), "T9: with the statements it hit")
end

const function testRetryReplacesTheEarlierRecord()
	const addEventHandler, dispatch = makeDispatcher()
	const state = { currentTestName = "", testPath = makeFakeFile() }
	const cov = { ["out/m.luau"] = { s = { 0, 0, 0 } } }
	const installation = { failure = nil, records = {} }
	PerTestCoverage.install(addEventHandler, function()
		return state
	end, function()
		return cov
	end, installation)
	const records = installation.records
	const flaky = { errors = {} }
	const other = { errors = {} }

	const function run(test, name: string, statement: number)
		state.currentTestName = name
		dispatch({ name = "test_start", test = test })
		cov["out/m.luau"].s[statement] += 1
		dispatch({ name = "test_done", test = test })
	end

	run(flaky, "flaky", 1)
	run(other, "other", 2)
	dispatch({ name = "test_retry", test = flaky })
	run(flaky, "flaky", 3)

	check(#records == 2, `T10: one record per test, got {#records}`)
	check(records[1].testCaseId == "flaky", "T10: the retried test keeps its place")
	check(records[2].testCaseId == "other", "T10: the other test keeps its record")
	check(
		contains(records[1].delta["out/m.luau"].s, 3)
			and not contains(records[1].delta["out/m.luau"].s, 1),
		"T10: the record holds the last attempt's delta"
	)
end

const function makeCircusState()
	const eventHandlers: { Handler } = {}

	return {
		addEventHandler = function(handler: Handler)
			table.insert(eventHandlers, handler)
		end,
		dispatch = function(event: Event)
			for _, handler in eventHandlers do
				handler(nil, event, {})
			end
		end,
		handlerCount = function()
			return #eventHandlers
		end,
	}
end

const CIRCUS_STATE_MODULE = { Name = "state" }

const CIRCUS_ROOT_MODULE = { Name = "JestCircus" }

const RuntimeClass = {}
RuntimeClass.__index = RuntimeClass

function RuntimeClass.new()
	return setmetatable({ internalRegistry = {} }, RuntimeClass)
end

function RuntimeClass:requireInternalModule(moduleScript: Module)
	local cached = self.internalRegistry[moduleScript]
	if cached == nil then
		cached = if moduleScript == CIRCUS_ROOT_MODULE
			then { run = function() end }
			else makeCircusState()
		self.internalRegistry[moduleScript] = cached
	end

	return cached
end

function RuntimeClass:setGlobalsForRuntime(globals: {})
	self.jestGlobals = globals
end

const function runTestFile(
	matcherState: MatcherState,
	coverage: Coverage,
	filePath: FakeInstance,
	cases: { { file: string, name: string } }
)
	const runtime = RuntimeClass.new()
	const circus = runtime:requireInternalModule(CIRCUS_STATE_MODULE)
	matcherState.testPath = filePath

	runtime:setGlobalsForRuntime({})

	for _, case in cases do
		matcherState.currentTestName = case.name
		circus.dispatch({ name = "test_start", test = case })
		coverage[case.file] = { s = { 1 } }
		circus.dispatch({ name = "test_done", test = case })
	end

	return circus
end

const function makeSpecFile(name: string): FakeInstance
	const root = makeInstance("game", nil)
	const replicatedStorage = makeInstance("ReplicatedStorage", root)

	return makeInstance(name, replicatedStorage)
end

const function armAgainst(coverage: Coverage, matcherState: MatcherState, stateModule: Module)
	return PerTestCoverage.arm({
		circusState = stateModule,
		getCoverage = function()
			return coverage
		end,
		getMatcherState = function()
			return matcherState
		end,
		runtimeClass = RuntimeClass,
	})
end

const function testInstallsInEveryTestFile()
	const coverage = {}
	const matcherState = {}
	const installation = armAgainst(coverage, matcherState, CIRCUS_STATE_MODULE)

	const first = runTestFile(matcherState, coverage, makeSpecFile("a.spec"), {
		{ file = "out/a1.luau", name = "a adds" },
		{ file = "out/a2.luau", name = "a subtracts" },
	})
	const second = runTestFile(matcherState, coverage, makeSpecFile("b.spec"), {
		{ file = "out/b1.luau", name = "b adds" },
		{ file = "out/b2.luau", name = "b subtracts" },
	})

	const records = installation.records
	check(installation.failure == nil, "T5: the install took")
	check(#records == 4, `T5: a record per case across both files, got {#records}`)
	check(records[1].testCaseId == "a adds", "T5: the first file's first case")
	check(records[4].testCaseId == "b subtracts", "T5: the second file's last case")
	check(records[1].testFilePath == "ReplicatedStorage/a.spec", "T5: records carry their own file")
	check(records[3].testFilePath == "ReplicatedStorage/b.spec", "T5: and the second file's")
	check(contains(records[3].delta["out/b1.luau"].s, 1), "T5: the case's own delta")
	check(first.handlerCount() == 1, "T5: one handler on the first file's list")
	check(second.handlerCount() == 1, "T5: one handler on the second file's list")
end

const function testDisarmStopsAttributing()
	const coverage = {}
	const matcherState = {}
	const installation = armAgainst(coverage, matcherState, CIRCUS_STATE_MODULE)

	PerTestCoverage.disarm()

	const circus = runTestFile(matcherState, coverage, makeSpecFile("c.spec"), {
		{ file = "out/c1.luau", name = "c adds" },
	})

	check(#installation.records == 0, "T6: a disarmed run records nothing")
	check(circus.handlerCount() == 0, "T6: and installs no handler")
end

const function testMissingAddEventHandlerIsReported()
	const coverage = {}
	const matcherState = {}
	const installation = armAgainst(coverage, matcherState, CIRCUS_ROOT_MODULE)

	const ok = pcall(runTestFile, matcherState, coverage, makeSpecFile("d.spec"), {
		{ file = "out/d1.luau", name = "d adds" },
	})

	check(ok, "T7: the failed install does not break the test file")
	check(installation.failure ~= nil, "T7: the failure is reported on the installation")
	check(#installation.records == 0, "T7: and nothing is attributed")
	PerTestCoverage.disarm()
end

const function testProjectsOfOnePackageKeepSeparateAccumulators()
	const coverage = {}
	const matcherState = {}

	const firstInstallation = armAgainst(coverage, matcherState, CIRCUS_STATE_MODULE)
	runTestFile(matcherState, coverage, makeSpecFile("e.spec"), {
		{ file = "out/e1.luau", name = "e adds" },
	})

	const secondInstallation = armAgainst(coverage, matcherState, CIRCUS_STATE_MODULE)
	const secondCircus = runTestFile(matcherState, coverage, makeSpecFile("f.spec"), {
		{ file = "out/f1.luau", name = "f adds" },
	})

	check(
		#firstInstallation.records == 1,
		`T8: the finished project's records survive the next, got {#firstInstallation.records}`
	)
	check(firstInstallation.records[1].testCaseId == "e adds", "T8: and stay the ones it returned")
	check(#secondInstallation.records == 1, "T8: the second project records its own case")
	check(secondInstallation.records[1].testCaseId == "f adds", "T8: from its own test file")
	check(secondInstallation.failure == nil, "T8: the second project's install took")
	check(secondCircus.handlerCount() == 1, "T8: one handler on the second project's file")
	PerTestCoverage.disarm()
end

testRecordsCoverage()
testRecordsEmptyTest()
testSequentialTests()
testHandlerRecordsErrors()
testInstallsInEveryTestFile()
testDisarmStopsAttributing()
testMissingAddEventHandlerIsReported()
testProjectsOfOnePackageKeepSeparateAccumulators()
testFailingTestStillRecordsItsDelta()
testRetryReplacesTheEarlierRecord()

print("ALL OK")
