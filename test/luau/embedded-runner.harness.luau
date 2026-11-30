--!nocheck
local activeScheduling = 0

local function fail(message: string)
	error(message, 0)
end

local function check(condition: boolean, message: string)
	if not condition then
		fail(message)
	end
end

local listeners = {}
local MessageOut = {}

function MessageOut:Connect(handler)
	local id = {}
	listeners[id] = handler
	return {
		Disconnect = function()
			listeners[id] = nil
		end,
	}
end

local OUTPUT = { Value = 0 }
local WARNING = { Value = 2 }

local Enum = { MessageType = { MessageOutput = OUTPUT, MessageWarning = WARNING } }

local taskWaits = {}

local armed = {}

local task = {
	wait = function(seconds: number)
		table.insert(taskWaits, seconds)
		return seconds
	end,
	spawn = function(target, ...)
		local thread = if type(target) == "thread" then target else coroutine.create(target)
		local ok, err = coroutine.resume(thread, ...)
		if not ok then
			fail("task.spawn thread errored: " .. tostring(err))
		end

		return thread
	end,
	delay = function(seconds: number, callback)
		local thread = coroutine.create(callback)
		table.insert(armed, { seconds = seconds, thread = thread })
		return thread
	end,
	cancel = function(target)
		for index, entry in armed do
			if entry.thread == target then
				table.remove(armed, index)
				coroutine.close(target)
				return
			end
		end

		fail("task.cancel: thread is not armed")
	end,
}

local function elapse()
	local due = armed
	armed = {}
	for _, entry in due do
		local ok, err = coroutine.resume(entry.thread)
		if not ok then
			fail("deadline thread errored: " .. tostring(err))
		end
	end
end

local function emit(message: string, messageType)
	for _, handler in listeners do
		handler(message, messageType)
	end
end

local encoded = {}
local encodeCount = 0
local HttpService = {}

function HttpService:JSONEncode(value)
	encodeCount += 1
	local token = "json#" .. encodeCount
	encoded[token] = value
	return token
end

function HttpService:JSONDecode(token)
	return encoded[token]
end

local queueItems = {}
local sortedMaps = {}
local removedReads = {}
local requeueFailures = 0
local queuePriority = {}
local addedTtls = {}

local function sortedMapFor(id: string)
	local existing = sortedMaps[id]
	if existing ~= nil then
		return existing
	end

	local map = { items = {} }
	function map:GetAsync(key: string)
		return self.items[key]
	end
	function map:SetAsync(key: string, value, _ttl: number)
		self.items[key] = value
		return true
	end

	sortedMaps[id] = map
	return map
end

local MemoryStoreService = {}

local function popHighestPriority()
	local best = nil
	for index, item in queueItems do
		if best == nil or (queuePriority[item] or 0) > (queuePriority[queueItems[best]] or 0) then
			best = index
		end
	end

	return if best == nil then nil else table.remove(queueItems, best)
end

function MemoryStoreService:GetQueue()
	return {
		ReadAsync = function()
			local item = popHighestPriority()
			return if item == nil then {} else { item }, item
		end,
		AddAsync = function(_self, value, expiration, priority)
			if requeueFailures > 0 then
				requeueFailures -= 1
				error("AddAsync exploded", 0)
			end

			table.insert(queueItems, value)
			table.insert(addedTtls, expiration)
			queuePriority[value] = priority
		end,
		RemoveAsync = function(_self, removeId)
			table.insert(removedReads, removeId)
		end,
	}
end

function MemoryStoreService:GetSortedMap(id: string)
	return sortedMapFor(id)
end

local services = {
	HttpService = HttpService,
	LogService = { MessageOut = MessageOut },
	MemoryStoreService = MemoryStoreService,
}

local game = {}

function game:GetService(name: string)
	local service = services[name]
	check(service ~= nil, "GetService: no such service " .. name)
	return service
end

local function warn() end

local _G = {}

local materializeFails = {}
local jestFails = {}
local jestRedTests = {}
local jestMissing = {}
local jestBanners = {}
local stagingCalls = {}
local sharedIsMissing = false
local silent = {}
local jestHangs = {}
local jestParks = {}

local YIELD_WARNING = "Infinite yield possible on 'ReplicatedStorage.shared:WaitForChild(\"x\")'"

local function say(pkg: string, message: string, messageType)
	if not silent[pkg] then
		emit(message, messageType)
	end
end

local liveRecords: any = nil
local jestSawConfig: any = nil

local function makeInstance(name: string, children: any?): any
	local instance = { Name = name, children = children or {} }

	function instance:FindFirstChild(childName: string)
		return self.children[childName]
	end

	function instance:IsA(className: string)
		return className == "ModuleScript"
	end

	return instance
end

local function makeSpecFile(name: string): any
	local root = { Name = "game", Parent = nil }
	local replicatedStorage = { Name = "ReplicatedStorage", Parent = root }

	return { Name = name, Parent = replicatedStorage }
end

local matcherState: any = { currentTestName = nil, testPath = nil }

local RuntimeClass: any = {}

function RuntimeClass.setGlobalsForRuntime() end

local function makeCircusState()
	local handlers: { any } = {}

	return {
		addEventHandler = function(handler: any)
			table.insert(handlers, handler)
		end,
		dispatch = function(name: string)
			for _, handler in handlers do
				handler(nil, { name = name })
			end
		end,
	}
end

local function reachTest(fileName: string, caseName: string)
	local circusState = makeCircusState()
	local runtime = {
		requireInternalModule = function()
			return circusState
		end,
	}

	matcherState.testPath = makeSpecFile(fileName)
	RuntimeClass.setGlobalsForRuntime(runtime, {})
	matcherState.currentTestName = caseName
	circusState.dispatch("test_start")
end

local JestModule = makeInstance("Jest")
local CircusStateModule = makeInstance("state")
local CircusModule =
	makeInstance("JestCircus", { circus = makeInstance("circus", { state = CircusStateModule }) })
local ExpectModule = makeInstance("Expect")
local RobloxSharedModule = makeInstance("RobloxShared")

local function makeWriteable(): any
	local writeable = { _writeFn = print }
	function writeable:write(data: string)
		self._writeFn(data)
	end

	return writeable
end

local RobloxSharedExports = {
	nodeUtils = { process = { stderr = makeWriteable(), stdout = makeWriteable() } },
}
local RuntimeModule = makeInstance("JestRuntime")

local writeStdout = print
local deferredPrints = {}
local flushedPrints = {}

local function print(message: string)
	table.insert(deferredPrints, message)
end

local function flushPrints()
	local queued = deferredPrints
	deferredPrints = {}
	for _, message in queued do
		table.insert(flushedPrints, message)
		emit(message, OUTPUT)
	end
end

local Jest = {
	runCLI = function(_, config)
		check(activeScheduling == 1, "Jest starts with one scheduling owner")
		return {
			expect = function()
				flushPrints()
				local pkg = config.pkg
				jestSawConfig = config
				say(pkg, "jest:" .. pkg, OUTPUT)
				say(pkg, "warn:" .. pkg, WARNING)
				reachTest(pkg .. ".spec", pkg .. " wedges")
				local banner = jestBanners[pkg]
				if banner then
					RobloxSharedExports.nodeUtils.process.stdout:write(banner)
				end

				if jestFails[pkg] then
					error("jest exploded in " .. pkg, 0)
				end

				if jestHangs[pkg] then
					emit(YIELD_WARNING, WARNING)
					coroutine.yield()
					fail("the parked package was resumed")
				end

				if jestParks[pkg] then
					coroutine.yield()
					fail("the abandoned package was resumed")
				end

				_G.__jest_roblox_cov["Packages/" .. pkg] = { 1 }
				if liveRecords ~= nil then
					table.insert(liveRecords, {
						delta = { ["Packages/" .. pkg] = { 1 } },
						testCaseId = "covers " .. pkg,
						testFilePath = "Packages/" .. pkg .. "/init.spec",
					})
				end

				return { results = { success = not jestRedTests[pkg] } }
			end,
		}
	end,
}

local stubs = {
	["./cooperative-scheduler"] = {
		arm = function()
			check(activeScheduling == 0, "previous package did not disarm scheduling")
			activeScheduling += 1
			return function()
				check(activeScheduling == 1, "scheduling stopped more than once")
				activeScheduling -= 1
				return nil
			end
		end,
	},
	["../instance-resolver"] = {
		getJest = function(config)
			if jestMissing[config.pkg] then
				emit("missing:" .. config.pkg, WARNING)
				error("Failed to find Jest instance for " .. config.pkg, 0)
			end

			return JestModule
		end,
		findInstance = function(path)
			return path
		end,
		findRobloxShared = function()
			return if sharedIsMissing then nil else RobloxSharedModule
		end,
		findSiblingPackage = function(_module, name)
			if name == "JestCircus" then
				return CircusModule
			end

			return if name == "JestRuntime" then RuntimeModule else ExpectModule
		end,
		findCircusModule = function(circusPackage, name: string)
			local circus = circusPackage:FindFirstChild("circus")
			return if circus then circus:FindFirstChild(name) else nil
		end,
	},
	["./materializer"] = {
		materialize = function(pkg)
			table.insert(stagingCalls, "materialize:" .. pkg)
			say(pkg, "materialize:" .. pkg, OUTPUT)
			if materializeFails[pkg] then
				error("no stage for " .. pkg, 0)
			end
		end,
		reset = function()
			table.insert(stagingCalls, "reset")
			emit("reset", WARNING)
		end,
	},
	["../phase-timing"] = {
		build = function()
			return nil
		end,
	},
	["../promise-error"] = {
		normalize = function(err)
			return tostring(err)
		end,
	},
	["../setup-timing"] = {
		patch = function()
			return nil
		end,
		unpatch = function() end,
		getSeconds = function()
			return 0
		end,
	},
	["../snapshot-patch"] = {
		patch = function()
			return nil
		end,
		unpatch = function() end,
	},
	["../circus-state-release"] = {
		patch = function() end,
	},
	["./per-test-coverage"] = {
		arm = function()
			liveRecords = {}
			return { failure = nil, records = liveRecords }
		end,
		disarm = function() end,
	},
}

local function require(target)
	if target == JestModule then
		return Jest
	end

	if target == CircusModule then
		return { getState = function() end, run = function() end }
	end

	if target == CircusStateModule then
		return { addEventHandler = function() end }
	end

	if target == RobloxSharedModule then
		return RobloxSharedExports
	end

	if target == ExpectModule then
		return {
			getState = function()
				return matcherState
			end,
		}
	end

	if target == RuntimeModule then
		return RuntimeClass
	end

	local stub = stubs[target]
	check(stub ~= nil, "unstubbed require: " .. tostring(target))
	return stub
end

stubs["../intercept-writeable"] = __INTERCEPT_WRITEABLE_MODULE__
stubs["./intercept-writeable"] = stubs["../intercept-writeable"]
stubs["./instance-resolver"] = stubs["../instance-resolver"]
stubs["../process-capture"] = __PROCESS_CAPTURE_MODULE__
stubs["../game-output-capture"] = __CAPTURE_MODULE__
stubs["./game-output-capture"] = stubs["../game-output-capture"]
stubs["./bail"] = __BAIL_MODULE__
stubs["../last-seen"] = __LAST_SEEN_MODULE__
stubs["./last-seen"] = stubs["../last-seen"]
stubs["../runner-result"] = __RUNNER_RESULT_MODULE__
stubs["../infinite-yield"] = __INFINITE_YIELD_MODULE__
stubs["./result-budget"] = __RESULT_BUDGET_MODULE__

for key, stub in table.clone(stubs) do
	local name = string.match(key, "^%.%./(.+)$")
	if name ~= nil and stubs["./" .. name] == nil then
		stubs["./" .. name] = stub
	end
end
stubs["../run-once"] = __RUN_ONCE_MODULE__

local EmbeddedRunner = __MODULE__

local function entryFor(pkg: string)
	return { pkg = pkg, project = "unit", config = { pkg = pkg, projects = { "unit" } } }
end

local function messagesOf(result)
	local decoded = if result.gameOutput then HttpService:JSONDecode(result.gameOutput) else {}
	local messages = {}
	for _, record in decoded do
		table.insert(messages, record.message)
	end

	return messages
end

local function has(messages, wanted: string): boolean
	for _, message in messages do
		if message == wanted then
			return true
		end
	end

	return false
end

local function hasPart(messages, wanted: string): boolean
	for _, message in messages do
		if string.find(message, wanted, 1, true) ~= nil then
			return true
		end
	end

	return false
end

local function budgetedEntryFor(pkg: string, budgetMs: number)
	local entry = entryFor(pkg)
	entry.config.runnerTimeoutMs = budgetMs
	return entry
end

local function runInThread(fn)
	local outcome = { done = false }
	local thread = coroutine.create(function()
		outcome.results, outcome.second = fn()
		outcome.done = true
	end)

	local ok, err = coroutine.resume(thread)
	check(ok, "batch thread errored: " .. tostring(err))
	return outcome
end

local function payloadFor(pkgs, payload)
	local entries = {}
	for _, pkg in pkgs do
		table.insert(entries, entryFor(pkg))
	end

	local full = { entries = entries }
	for key, value in payload or {} do
		full[key] = value
	end

	return full
end

local function run(pkgs, payload)
	return EmbeddedRunner.runEmbedded({}, payloadFor(pkgs, payload))
end

local function runBailing(pkgs)
	return run(pkgs, { bail = true })
end

local function stealingPayload(pkgs, payload)
	local full = payloadFor(pkgs, payload)
	full.invisibilityWindowSeconds = 90
	full.queueId = "q"
	return full
end

local function runStealing(pkgs, payload)
	queueItems = {}
	queuePriority = {}
	removedReads = {}
	addedTtls = {}
	taskWaits = {}
	for _, pkg in pkgs do
		table.insert(queueItems, { pkg = pkg, project = "unit" })
	end

	return EmbeddedRunner.runWorkStealing({}, stealingPayload(pkgs, payload))
end

local function testResultsNameTheirJob()
	local payload = payloadFor({ "a", "b" })
	payload.entries[1].config.runnerJobIndex = 7
	payload.entries[2].config.runnerJobIndex = 3
	local results = EmbeddedRunner.runEmbedded({}, payload)

	check(results[1].jobIndex == 7, "job index: a names its job")
	check(results[2].jobIndex == 3, "job index: b names its job")
	check(payload.entries[1].config.runnerJobIndex == 7, "job index: the payload keeps its index")
end

local function testWindowAndNoBleedAcrossPackages()
	local results = run({ "a", "b" })
	local a = messagesOf(results[1])
	local b = messagesOf(results[2])

	check(has(a, "materialize:a") and has(a, "jest:a"), "T1: a has its own output")
	check(not has(a, "materialize:b") and not has(a, "jest:b"), "T1: a has none of b's output")
	check(has(b, "materialize:b") and has(b, "jest:b"), "T1: b has its own output")
	check(not has(b, "materialize:a") and not has(b, "jest:a"), "T1: b has none of a's output")
	check(not has(a, "reset") and not has(b, "reset"), "T1: reset output is attributed to neither")
end

local function testRecordShape()
	local results = run({ "a" })
	local decoded = HttpService:JSONDecode(results[1].gameOutput)

	local sawWarning = false
	for _, record in decoded do
		check(type(record.message) == "string", "T2: message is a string")
		check(type(record.messageType) == "number", "T2: messageType is a number")
		check(type(record.timestamp) == "number", "T2: timestamp is a number")
		if record.message == "warn:a" then
			sawWarning = record.messageType == 2
		end
	end

	check(sawWarning, "T2: warning records keep their message type")
end

local FAILURE_CASES = {
	{ flags = materializeFails, pkg = "c", wanted = "materialize:c", label = "stage failure" },
	{ flags = jestFails, pkg = "d", wanted = "warn:d", label = "Jest rejection" },
	{ flags = jestMissing, pkg = "e", wanted = "missing:e", label = "runner failure" },
}

local function testFailuresKeepOutput()
	for _, case in FAILURE_CASES do
		case.flags[case.pkg] = true
		local results = run({ case.pkg })
		case.flags[case.pkg] = nil

		local decoded = HttpService:JSONDecode(results[1].jestOutput)
		check(decoded.success == false, "T3: " .. case.label .. " is a per-package failure")
		check(has(messagesOf(results[1]), case.wanted), "T3: " .. case.label .. " keeps its output")
	end
end

local function testSilentPackageHasNoOutput()
	silent.f = true
	local results = run({ "f" })
	silent.f = nil

	check(results[1].gameOutput == nil, "T4: silent package has no gameOutput")
end

local function testBailStopsTheWalk()
	jestRedTests.a = true
	local results, outcome = runBailing({ "a", "b", "c" })
	jestRedTests.a = nil

	check(#results == 1, "T5: the walk stops after the failing package")
	check(results[1].pkg == "a", "T5: the failing package is still reported")
	check(outcome.bailed, "T5: the outcome says it bailed")
	check(not outcome.deferred, "T5: a bail is not a deferral, no replacement task")
end

local function testFailureWithoutBailRunsOn()
	jestRedTests.a = true
	local results, outcome = run({ "a", "b", "c" })
	jestRedTests.a = nil

	check(#results == 3, "T6: no --bail runs every package")
	check(not outcome.bailed, "T6: no --bail never reports a bail")
end

local function testBailStopsThePopLoop()
	jestRedTests.a = true
	local results, outcome = runStealing({ "a", "b", "c" }, { bail = true, bailMapId = "bail-map" })
	jestRedTests.a = nil

	check(#results == 1, "T7: the pop loop stops after the failing package")
	check(outcome.bailed, "T7: the outcome says it bailed")
	check(sortedMaps["bail-map"] ~= nil, "T7: the trip is broadcast to the signal map")
	check(next(sortedMaps["bail-map"].items) ~= nil, "T7: the signal map holds a signal")
	check(#queueItems == 2, "T7: the packages it never reached stay in the queue")
end

local function testSiblingSignalStopsBeforeFirstPop()
	sortedMaps["sibling-map"] = nil
	local planted = sortedMapFor("sibling-map")
	planted:SetAsync("signal", { bailed = true }, 600)

	local results, outcome = runStealing({ "a", "b" }, { bail = true, bailMapId = "sibling-map" })

	check(#results == 0, "T8: a task that sees a sibling's signal takes nothing")
	check(outcome.bailed, "T8: the outcome says it bailed")
	check(#queueItems == 2, "T8: it leaves the queue untouched")
end

local function testPopLoopWithoutBailDrains()
	jestRedTests.a = true
	local results, outcome = runStealing({ "a", "b" }, {})
	jestRedTests.a = nil

	check(#results == 2, "T9: no --bail drains the queue")
	check(not outcome.bailed, "T9: no --bail never reports a bail")
end

local function coveredEntryFor(pkg: string)
	return {
		pkg = pkg,
		project = "unit",
		config = {
			pkg = pkg,
			projects = { "unit" },
			runnerCoverage = true,
			runnerPerTestCoverage = true,
		},
	}
end

local function runCovered(pkgs)
	local entries = {}
	for _, pkg in pkgs do
		table.insert(entries, coveredEntryFor(pkg))
	end

	return EmbeddedRunner.runEmbedded({}, { entries = entries })
end

local function runnerFieldsOf(result)
	return HttpService:JSONDecode(result.jestOutput).runner
end

local function testPerTestCoverageReachesTheWire()
	liveRecords = nil
	local results = runCovered({ "a" })
	local runner = runnerFieldsOf(results[1])

	check(runner ~= nil, "T10: a coverage run carries runner fields")
	check(runner.coverage["Packages/a"] ~= nil, "T10: the cumulative sink is reported")
	check(runner.perTestCoverage ~= nil, "T10: per-test attribution is reported")
	check(#runner.perTestCoverage == 1, "T10: one record per test that covered something")
	check(runner.perTestCoverage[1].testCaseId == "covers a", "T10: the record names its test")
end

local function testPerTestCoverageIsPerPackage()
	liveRecords = nil
	local results = runCovered({ "a", "b" })

	local first = runnerFieldsOf(results[1]).perTestCoverage
	local second = runnerFieldsOf(results[2]).perTestCoverage

	check(#first == 1 and first[1].testCaseId == "covers a", "T11: a records only its own test")
	check(#second == 1 and second[1].testCaseId == "covers b", "T11: b records only its own test")
end

local function testRunnerFlagsAreStripped()
	liveRecords = nil
	jestSawConfig = nil
	runCovered({ "a" })

	check(jestSawConfig ~= nil, "T12: Jest ran")
	check(jestSawConfig.runnerCoverage == nil, "T12: the coverage flag is stripped")
	check(jestSawConfig.runnerPerTestCoverage == nil, "T12: the attribution flag is stripped")
end

local function testCoverageWithoutAttribution()
	liveRecords = nil
	local entry = coveredEntryFor("a")
	entry.config.runnerPerTestCoverage = nil
	local results = EmbeddedRunner.runEmbedded({}, { entries = { entry } })
	local runner = runnerFieldsOf(results[1])

	check(liveRecords == nil, "T13: no attribution flag installs no hook")
	check(runner.coverage ~= nil, "T13: coverage is still reported")
	check(runner.perTestCoverage == nil, "T13: no attribution means no field")
end

local function testInfiniteYieldFailsOnlyItsPackage()
	jestHangs.a = true
	local results = run({ "a", "b" })
	jestHangs.a = nil

	check(#results == 2, "T14: the batch runs on past the parked package")

	local parked = HttpService:JSONDecode(results[1].jestOutput)
	check(parked.success == false, "T14: the parked package fails")
	check(
		string.find(parked.err, "Infinite yield detected", 1, true) ~= nil,
		"T14: the failure names the infinite yield"
	)
	check(
		string.find(
			parked.err,
			'Last test seen: "a wedges" in ReplicatedStorage/a.spec (running for',
			1,
			true
		) ~= nil,
		"T14: and the test the package was in, got " .. parked.err
	)
	check(has(messagesOf(results[1]), YIELD_WARNING), "T14: the warning is kept as its output")

	local second = HttpService:JSONDecode(results[2].jestOutput)
	check(second.success == true, "T14: the next package still runs")
end

local function testElapsedBudgetAbandonsOnlyItsPackage()
	jestParks.a = true

	local outcome = runInThread(function()
		return EmbeddedRunner.runEmbedded({}, {
			entries = { budgetedEntryFor("a", 5000), budgetedEntryFor("b", 5000) },
		})
	end)

	check(not outcome.done, "T15: the batch waits while the package is within budget")

	elapse()
	jestParks.a = nil

	local results = outcome.results
	check(outcome.done, "T15: the elapsed budget resumes the batch")
	check(#results == 2, "T15: the batch runs on past the abandoned package")

	local abandoned = HttpService:JSONDecode(results[1].jestOutput)
	check(abandoned.success == false, "T15: an abandoned package is a failure")
	check(
		abandoned.runner.abandon == "timeout",
		"T15: the abandoned package says the budget is what ended it"
	)
	check(
		string.find(abandoned.err, "Timed out after 5s", 1, true) ~= nil,
		"T15: the failure names the budget"
	)
	check(
		string.find(
			abandoned.err,
			'Last test seen: "a wedges" in ReplicatedStorage/a.spec (running for',
			1,
			true
		) ~= nil,
		"T15: and the test the package was in, got " .. abandoned.err
	)

	check(has(messagesOf(results[1]), "reset"), "T15: the abandoned package tears its stage down")

	local second = HttpService:JSONDecode(results[2].jestOutput)
	check(second.success == true, "T15: the next package still runs")
	check(second.runner == nil, "T15: a package that finished names no abandon reason")
	check(
		has(messagesOf(results[2]), "materialize:b"),
		"T15: the next package stages itself afresh"
	)
end

local function testTheRecordLandsInTheAbandonedPackagesOutput()
	deferredPrints = {}
	flushedPrints = {}
	jestParks.a = true

	local outcome = runInThread(function()
		return EmbeddedRunner.runEmbedded({}, {
			entries = { budgetedEntryFor("a", 5000), budgetedEntryFor("b", 5000) },
		})
	end)

	elapse()
	jestParks.a = nil

	local results = outcome.results
	local note = 'Last test seen: "a wedges" in ReplicatedStorage/a.spec'
	check(hasPart(flushedPrints, note), "T15b: the run still prints the record")
	check(
		hasPart(messagesOf(results[1]), note),
		"T15b: the abandoned package's own Game Output carries it"
	)
	check(
		not hasPart(messagesOf(results[2]), note),
		"T15b: and the package that ran next carries it nowhere"
	)
end

local function testWithinBudgetLeavesTheReasonAbsent()
	local results = EmbeddedRunner.runEmbedded({}, { entries = { budgetedEntryFor("a", 5000) } })

	local decoded = HttpService:JSONDecode(results[1].jestOutput)
	check(decoded.success == true, "T16: the package passed")
	check(decoded.runner == nil, "T16: a package within budget names no abandon reason")
end

local function testElapsedBudgetBailsTheBatch()
	jestParks.a = true

	local outcome = runInThread(function()
		return EmbeddedRunner.runEmbedded({}, {
			bail = true,
			entries = { budgetedEntryFor("a", 5000), budgetedEntryFor("b", 5000) },
		})
	end)

	elapse()
	jestParks.a = nil

	local results, runOutcome = outcome.results, outcome.second
	check(#results == 1, "T17: the batch stops at the abandoned package")
	check(
		HttpService:JSONDecode(results[1].jestOutput).runner.abandon == "timeout",
		"T17: and that package is the abandoned one"
	)
	check(runOutcome.bailed == true, "T17: the task reports the bail")
end

local HUGE_PKG = string.rep("z", 5000)
local SMALL_BUDGET_BYTES = 3000

local function testOversizedEntryIsDeferredNotCommitted()
	local results, outcome = run({ "a", "b", HUGE_PKG }, { resultBudgetBytes = SMALL_BUDGET_BYTES })

	check(#results == 2, "T18: the oversized entry is not in the results")
	check(results[1].pkg == "a" and results[2].pkg == "b", "T18: the entries that fit are kept")
	check(outcome.deferred, "T18: the outcome asks for a replacement task")
	check(not outcome.bailed, "T18: a deferral is not a bail")
end

local function testEntryOverTheWholeBudgetStillGoesOut()
	local results, outcome = run({ HUGE_PKG, "a" }, { resultBudgetBytes = SMALL_BUDGET_BYTES })

	check(#results == 1, "T19: the oversized first entry is the only one")
	check(results[1].pkg == HUGE_PKG, "T19: and it is returned rather than dropped")
	check(outcome.deferred, "T19: the entries behind it are deferred")
end

local function testDroppedEntryIsNotStreamed()
	sortedMaps["stream-map"] = nil
	local results = run({ "a", HUGE_PKG }, {
		resultBudgetBytes = SMALL_BUDGET_BYTES,
		sortedMapId = "stream-map",
	})

	check(#results == 1, "T20: only the entry that fits is kept")
	local streamed = sortedMaps["stream-map"].items
	check(streamed["a::unit"] ~= nil, "T20: the entry that fits is streamed")
	check(streamed[HUGE_PKG .. "::unit"] == nil, "T20: the dropped entry is not streamed")
end

local function testOversizedEntryGoesBackOnTheQueue()
	local results, outcome = runStealing(
		{ "a", "b", HUGE_PKG },
		{ resultBudgetBytes = SMALL_BUDGET_BYTES }
	)

	check(#results == 2, "T21: the oversized entry is not in the results")
	check(outcome.deferred, "T21: the outcome asks for a replacement task")
	check(#queueItems == 1, "T21: the item it dropped is back on the queue")
	check(queueItems[1].pkg == HUGE_PKG, "T21: and it is the one it dropped")
	check(#removedReads == 3, "T21: every read is settled, the put-back one included")
end

local function testReplacementTakesTheDroppedItemFirst()
	local pkgs = { "a", HUGE_PKG, "b", "c" }
	local options = { resultBudgetBytes = SMALL_BUDGET_BYTES }
	local first = runStealing(pkgs, options)
	check(#first == 1 and first[1].pkg == "a", "T22: the first task drops the oversized entry")

	local replacement = EmbeddedRunner.runWorkStealing({}, stealingPayload(pkgs, options))

	check(replacement[1] ~= nil, "T22: the replacement task takes something")
	check(replacement[1].pkg == HUGE_PKG, "T22: and takes the dropped entry first")
end

local function testRequeueUsesTheSeededTtl()
	runStealing(
		{ "a", "b", HUGE_PKG },
		{ queueTtlSeconds = 120, resultBudgetBytes = SMALL_BUDGET_BYTES }
	)

	check(#addedTtls == 1 and addedTtls[1] == 120, "T23: the put-back names the payload's TTL")
end

local function testFailedRequeueLeavesTheReadStanding()
	requeueFailures = 100
	local results, outcome = runStealing(
		{ "a", "b", HUGE_PKG },
		{ resultBudgetBytes = SMALL_BUDGET_BYTES }
	)
	requeueFailures = 0

	check(#results == 2, "T24: the oversized entry is still dropped")
	check(outcome.deferred, "T24: and still asks for a replacement task")
	check(#queueItems == 0, "T24: nothing landed back on the queue")
	check(#removedReads == 2, "T24: the read it could not put back is left standing")
	check(#taskWaits > 0, "T24: it retried before giving up")
end

local function testRefusedRequeueIsRetried()
	requeueFailures = 2
	local results, outcome = runStealing(
		{ "a", "b", HUGE_PKG },
		{ resultBudgetBytes = SMALL_BUDGET_BYTES }
	)
	requeueFailures = 0

	check(#results == 2, "T25: the oversized entry is still dropped")
	check(outcome.deferred, "T25: and still asks for a replacement task")
	check(#queueItems == 1, "T25: the retry lands the item back on the queue")
	check(queueItems[1].pkg == HUGE_PKG, "T25: and it is the one it dropped")
	check(#removedReads == 3, "T25: the read is settled once the put-back lands")
	check(#taskWaits == 2, "T25: it waited between attempts rather than hammering")
	check(taskWaits[2] > taskWaits[1], "T25: and backed off further each time")
end

local PHASE_CASES = {
	{ flags = materializeFails, pkg = "c", phase = "staging", label = "stage failure" },
	{ flags = jestMissing, pkg = "e", phase = "resolveJest", label = "runner failure" },
	{ flags = jestFails, pkg = "d", phase = "run", label = "Jest rejection" },
}

local function testFailuresNameTheirPhase()
	for _, case in PHASE_CASES do
		case.flags[case.pkg] = true
		local results = run({ case.pkg })
		case.flags[case.pkg] = nil

		local decoded = HttpService:JSONDecode(results[1].jestOutput)
		check(decoded.runner ~= nil, "T26: " .. case.label .. " carries runner fields")
		check(
			decoded.runner.phase == case.phase,
			"T26: " .. case.label .. " reports phase " .. case.phase
		)
	end
end

local function testFailureReportsWhetherOutputWasWatched()
	jestFails.a = true
	local watched = run({ "a" })
	sharedIsMissing = true
	local unwatched = run({ "a" })
	sharedIsMissing = false
	jestFails.a = nil

	local watchedRunner = HttpService:JSONDecode(watched[1].jestOutput).runner
	local unwatchedRunner = HttpService:JSONDecode(unwatched[1].jestOutput).runner
	check(watchedRunner.captureInstalled == true, "T27: an installed tap is reported")
	check(unwatchedRunner.captureInstalled == false, "T27: a tap that never went on is too")
end

local function testFailureBeforeTheTapAnswersNothing()
	jestMissing.e = true
	local results = run({ "e" })
	jestMissing.e = nil

	local runner = HttpService:JSONDecode(results[1].jestOutput).runner
	check(runner.captureInstalled == nil, "T28: an unattempted tap reports no answer")
end

local function testJestStdoutReachesBannerOutput()
	jestBanners.a = "No tests found in a"
	jestFails.a = true
	local results = run({ "a" })
	jestFails.a = nil
	jestBanners.a = nil

	local banner = results[1].bannerOutput
	check(banner ~= nil, "T29: a package that wrote to stdout has Banner Output")
	local written = {}
	for _, record in HttpService:JSONDecode(banner) do
		table.insert(written, record.message)
	end

	check(has(written, "No tests found in a"), "T29: carrying what Jest wrote")
end

local function testTheTapIsPutBack()
	jestBanners.a = "only a said this"
	local first = run({ "a" })
	local second = run({ "b" })

	jestBanners.a = nil
	check(first[1].bannerOutput ~= nil, "T30: the package that wrote has Banner Output")
	check(second[1].bannerOutput == nil, "T30: the package that did not write has none")
end

local function projectEntry(pkg: string, project: string)
	return { pkg = pkg, project = project, config = { pkg = pkg, projects = { project } } }
end

local fanOutBatches = {}

local function fanOut(entries)
	local keys = {}
	local results = {}
	for _, entry in entries do
		table.insert(keys, entry.pkg .. "/" .. entry.project)
		table.insert(results, EmbeddedRunner.runStagedEntry({}, entry))
	end

	table.insert(fanOutBatches, table.concat(keys, ","))
	return results
end

local function runFannedOut(entries, payload)
	stagingCalls = {}
	fanOutBatches = {}
	local full = { entries = entries }
	for key, value in payload or {} do
		full[key] = value
	end

	return EmbeddedRunner.runEmbedded({}, full, fanOut)
end

local function testFanOutStagesEachPackageOnce()
	local results = runFannedOut({
		projectEntry("a", "client"),
		projectEntry("a", "server"),
		projectEntry("b", "unit"),
	})

	check(#fanOutBatches == 2, "T31: one fan-out per package")
	check(fanOutBatches[1] == "a/client,a/server", "T31: a's projects fan out together")
	check(fanOutBatches[2] == "b/unit", "T31: b fans out alone")
	check(
		table.concat(stagingCalls, ",") == "materialize:a,reset,materialize:b,reset",
		"T31: each package is staged once and torn down after"
	)
	check(#results == 3, "T31: every entry comes back")
	check(results[2].project == "server" and results[3].pkg == "b", "T31: in request order")
end

local function testFanOutFilesThePackageOutputOnce()
	local results = runFannedOut({ projectEntry("a", "client"), projectEntry("a", "server") })
	local first = messagesOf(results[1])

	check(has(first, "materialize:a"), "T32: the capture spans staging")
	check(has(first, "jest:a"), "T32: the capture spans the projects' runs")
	check(results[2].gameOutput == nil, "T32: no second copy under a sibling project")
end

local function testFanOutStageFailureFailsThePackage()
	materializeFails.a = true
	local results = runFannedOut({
		projectEntry("a", "client"),
		projectEntry("a", "server"),
		projectEntry("b", "unit"),
	})
	materializeFails.a = nil

	check(#fanOutBatches == 1 and fanOutBatches[1] == "b/unit", "T33: only b fans out")
	for index = 1, 2 do
		local decoded = HttpService:JSONDecode(results[index].jestOutput)
		check(decoded.success == false, "T33: a's entry " .. index .. " failed")
	end

	check(results[3].pkg == "b", "T33: b still runs")
end

local function testFanOutBailStopsAtThePackage()
	jestRedTests.a = true
	local results, outcome = runFannedOut(
		{ projectEntry("a", "client"), projectEntry("a", "server"), projectEntry("b", "unit") },
		{ bail = true }
	)
	jestRedTests.a = nil

	check(#results == 2, "T34: the failing package's projects all report")
	check(outcome.bailed, "T34: the outcome says it bailed")
	check(#fanOutBatches == 1, "T34: no package after the failing one")
end

local function testStagedEntryLeavesStagingAlone()
	stagingCalls = {}
	local result = EmbeddedRunner.runStagedEntry({}, projectEntry("a", "client"))

	check(#stagingCalls == 0, "T35: the host neither materializes nor resets")
	check(result.gameOutput == nil, "T35: the host captures no Game Output")
	check(HttpService:JSONDecode(result.jestOutput).success == true, "T35: the entry ran")
end

local function testAbandonedStagedEntryLeavesTheStage()
	jestParks.a = true
	stagingCalls = {}
	local outcome = runInThread(function()
		return EmbeddedRunner.runStagedEntry({}, budgetedEntryFor("a", 5000))
	end)

	elapse()
	jestParks.a = nil

	check(outcome.done, "T36: the elapsed budget ends the entry")
	check(#stagingCalls == 0, "T36: the host does not tear the stage down")
end

testResultsNameTheirJob()
testWindowAndNoBleedAcrossPackages()
testRecordShape()
testFailuresKeepOutput()
testSilentPackageHasNoOutput()
testBailStopsTheWalk()
testFailureWithoutBailRunsOn()
testBailStopsThePopLoop()
testSiblingSignalStopsBeforeFirstPop()
testPopLoopWithoutBailDrains()
testPerTestCoverageReachesTheWire()
testPerTestCoverageIsPerPackage()
testRunnerFlagsAreStripped()
testCoverageWithoutAttribution()
testInfiniteYieldFailsOnlyItsPackage()
testElapsedBudgetAbandonsOnlyItsPackage()
testTheRecordLandsInTheAbandonedPackagesOutput()
testWithinBudgetLeavesTheReasonAbsent()
testElapsedBudgetBailsTheBatch()
testOversizedEntryIsDeferredNotCommitted()
testEntryOverTheWholeBudgetStillGoesOut()
testDroppedEntryIsNotStreamed()
testOversizedEntryGoesBackOnTheQueue()
testReplacementTakesTheDroppedItemFirst()
testRequeueUsesTheSeededTtl()
testFailedRequeueLeavesTheReadStanding()
testRefusedRequeueIsRetried()
testFailuresNameTheirPhase()
testFailureReportsWhetherOutputWasWatched()
testFailureBeforeTheTapAnswersNothing()
testJestStdoutReachesBannerOutput()
testTheTapIsPutBack()
testFanOutStagesEachPackageOnce()
testFanOutFilesThePackageOutputOnce()
testFanOutStageFailureFailsThePackage()
testFanOutBailStopsAtThePackage()
testStagedEntryLeavesStagingAlone()
testAbandonedStagedEntryLeavesTheStage()

check(activeScheduling == 0, "finished, failed, or abandoned package retained scheduling")
writeStdout("ALL OK")
