--!nonstrict
-- The spec fills the placeholder globals before the script runs.
local activeScheduling = 0

const function fail(message: string)
	error(message, 0)
end

const function check(condition: boolean, message: string)
	if not condition then
		fail(message)
	end
end

const listeners = {}
const MessageOut = {}

function MessageOut:Connect(handler)
	const id = {}
	listeners[id] = handler
	return {
		Disconnect = function()
			listeners[id] = nil
		end,
	}
end

const OUTPUT = { Value = 0 }
const WARNING = { Value = 2 }

const Enum = { MessageType = { MessageOutput = OUTPUT, MessageWarning = WARNING } }

local armed = {}
const deferredTasks = {}

const task = {
	spawn = function(target, ...)
		const thread = if type(target) == "thread" then target else coroutine.create(target)
		const ok, err = coroutine.resume(thread, ...)
		if not ok then
			fail(`task.spawn thread errored: {tostring(err)}`)
		end

		return thread
	end,
	defer = function(thread)
		table.insert(deferredTasks, thread)
	end,
	delay = function(seconds: number, callback)
		const thread = coroutine.create(callback)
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

const function elapse()
	const due = armed
	armed = {}
	for _, entry in due do
		const ok, err = coroutine.resume(entry.thread)
		if not ok then
			fail(`deadline thread errored: {tostring(err)}`)
		end
	end
end

const function deliverMessage(message: string, messageType)
	for _, handler in listeners do
		handler(message, messageType)
	end
end

const function resumeDeferredTasks()
	while #deferredTasks > 0 do
		const ok, err = coroutine.resume(table.remove(deferredTasks, 1))
		check(ok, `deferred thread errored: {tostring(err)}`)
	end
end

const function emit(message: string, messageType)
	deliverMessage(message, messageType)
	resumeDeferredTasks()
end

const encoded = {}
local encodeCount = 0
const HttpService = {}
local guidCount = 0

function HttpService:GenerateGUID()
	guidCount += 1
	return tostring(guidCount)
end

function HttpService:JSONEncode(value)
	encodeCount += 1
	const token = `json#{encodeCount}`
	encoded[token] = value
	return token
end

function HttpService:JSONDecode(token)
	return encoded[token]
end

const services = {
	HttpService = HttpService,
	LogService = { MessageOut = MessageOut },
}

const game = {}

function game:GetService(name: string)
	const service = services[name]
	check(service ~= nil, `GetService: no such service {name}`)
	return service
end

const _G = {}

local jestFails = {}
local jestParks = {}
local jestHangs = {}
local jestMissing = {}
const YIELD_WARNING = "Infinite yield possible on 'ReplicatedStorage.shared:WaitForChild(\"x\")'"
local jestBanners = {}

local jestSawConfig: { [string]: unknown }? = nil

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

const function makeSpecFile(name: string)
	const root = { Name = "game", Parent = nil }
	const replicatedStorage = { Name = "ReplicatedStorage", Parent = root }

	return { Name = name, Parent = replicatedStorage }
end

const matcherState: { currentTestName: string?, testPath: unknown } =
	{ currentTestName = nil, testPath = nil }

const RuntimeClass = {}

function RuntimeClass.setGlobalsForRuntime() end

const function makeCircusState()
	const handlers: { (unknown, { name: string }) -> () } = {}

	return {
		addEventHandler = function(handler: (unknown, { name: string }) -> ())
			table.insert(handlers, handler)
		end,
		dispatch = function(name: string)
			for _, handler in handlers do
				handler(nil, { name = name })
			end
		end,
	}
end

const function reachTest(fileName: string, caseName: string)
	const circusState = makeCircusState()
	const runtime = {
		requireInternalModule = function(_self, target)
			return if target.Name == "Expect"
				then {
					getState = function()
						return matcherState
					end,
				}
				else circusState
		end,
	}

	matcherState.testPath = makeSpecFile(fileName)
	RuntimeClass.setGlobalsForRuntime(runtime, {})
	matcherState.currentTestName = caseName
	circusState.dispatch("test_start")
end

const JestModule = makeInstance("Jest")
const CircusStateModule = makeInstance("state")
const CircusModule =
	makeInstance("JestCircus", { circus = makeInstance("circus", { state = CircusStateModule }) })
const ExpectModule = makeInstance("Expect")
const RuntimeModule = makeInstance("JestRuntime")
const RobloxSharedModule = makeInstance("RobloxShared")

const function makeWriteable()
	const writeable = { _writeFn = print }
	function writeable:write(data: string)
		self._writeFn(data)
	end

	return writeable
end

const RobloxSharedExports = {
	nodeUtils = { process = { stderr = makeWriteable(), stdout = makeWriteable() } },
}

local sharedIsMissing = false
local circusIsMissing = false
const NO_CIRCUS = "could not find Jest's jest-circus module"

const writeStdout = print
local deferredMessages = {}
local flushedPrints = {}
local deferOutputDrain = false

const function flushPrints()
	const queued = deferredMessages
	deferredMessages = {}
	for _, record in queued do
		const message, messageType = table.unpack(record)
		table.insert(flushedPrints, message)
		deliverMessage(message, messageType)
	end

	resumeDeferredTasks()
end

const function print(message: string)
	table.insert(deferredMessages, { message, OUTPUT })
	if
		not deferOutputDrain
		and string.find(message, "__JEST_ROBLOX_GAME_OUTPUT_FLUSH__:", 1, true) == 1
	then
		flushPrints()
	end
end

const function warn(message: string)
	table.insert(deferredMessages, { message, WARNING })
end

const Jest = {
	runCLI = function(_, config, projects)
		check(
			activeScheduling == (if circusIsMissing then 0 else 1),
			"Jest starts with one scheduling owner"
		)
		const project = projects[1]
		return {
			expect = function()
				flushPrints()
				jestSawConfig = config
				emit(`jest:{project}`, OUTPUT)
				reachTest(`{project}.spec`, `{project} wedges`)
				const banner = jestBanners[project]
				if banner then
					RobloxSharedExports.nodeUtils.process.stdout:write(banner)
				end

				if jestFails[project] then
					error(`jest exploded in {project}`, 0)
				end

				if jestHangs[project] then
					emit(YIELD_WARNING, WARNING)
					coroutine.yield()
					fail("the parked project was resumed")
				end

				if jestParks[project] then
					coroutine.yield()
					fail("the abandoned project was resumed")
				end

				return { results = { success = true, project = project } }
			end,
			cancel = function() end,
		}
	end,
}

const livePatches = { packageRuntime = 0, setupTiming = 0, snapshot = 0 }
local requireFails = false

const stubs = {
	["./cooperative-scheduler"] = {
		arm = function()
			check(activeScheduling == 0, "previous run did not disarm scheduling")
			activeScheduling += 1
			return function()
				check(activeScheduling == 1, "scheduling stopped more than once")
				activeScheduling -= 1
				return nil
			end
		end,
	},
	["./instance-resolver"] = {
		getJest = function(config)
			const project = config.projects[1]
			if jestMissing[project] then
				emit(`missing:{project}`, WARNING)
				error(`Failed to find Jest instance for {project}`, 0)
			end

			return JestModule
		end,
		findInstance = function(path)
			return path
		end,
		findRobloxShared = function()
			return if sharedIsMissing then nil else RobloxSharedModule
		end,
		findSiblingPackageWithChild = function(_module, options)
			return if not circusIsMissing
					and options.child == "circus"
					and options.names[1] == "JestCircus"
				then CircusModule
				else nil
		end,
		findSiblingPackage = function(_module, name)
			if name == "JestCircus" then
				return CircusModule
			end

			return if name == "JestRuntime" then RuntimeModule else ExpectModule
		end,
		findCircusModule = function(circusPackage, name: string)
			const circus = circusPackage:FindFirstChild("circus")
			return if circus then circus:FindFirstChild(name) else nil
		end,
	},
	["./package-runtime"] = {
		patch = function()
			livePatches.packageRuntime += 1
			return {}
		end,
		unpatch = function(state)
			if state ~= nil then
				livePatches.packageRuntime -= 1
			end
		end,
	},
	["./phase-timing"] = {
		build = function()
			return nil
		end,
	},
	["./promise-error"] = {
		normalize = function(err)
			return tostring(err)
		end,
	},
	["./setup-timing"] = {
		patch = function()
			livePatches.setupTiming += 1
			return {}
		end,
		unpatch = function(state)
			if state ~= nil then
				livePatches.setupTiming -= 1
			end
		end,
		getSeconds = function()
			return 0
		end,
	},
	["./snapshot-patch"] = {
		patch = function()
			livePatches.snapshot += 1
			return {}
		end,
		unpatch = function(state)
			if state ~= nil then
				livePatches.snapshot -= 1
			end
		end,
	},
	["./per-test-coverage"] = {
		arm = function()
			return { failure = nil, records = {} }
		end,
		disarm = function() end,
	},
	["./r-engine-test-progress"] = {
		arm = function(packages)
			if packages.circus == nil then
				error(NO_CIRCUS, 0)
			end

			return function()
				return nil
			end
		end,
	},
}

const function require(target)
	if target == JestModule then
		if requireFails then
			error("Jest failed to load", 0)
		end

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

	if target == RuntimeModule then
		return RuntimeClass
	end

	const stub = stubs[target]
	check(stub ~= nil, `unstubbed require: {tostring(target)}`)
	return stub
end

stubs["./intercept-writeable"] = __INTERCEPT_WRITEABLE_MODULE__
stubs["./process-capture"] = __PROCESS_CAPTURE_MODULE__
stubs["./game-output-capture"] = __CAPTURE_MODULE__
stubs["./infinite-yield"] = __INFINITE_YIELD_MODULE__
stubs["./last-seen"] = __LAST_SEEN_MODULE__
stubs["./runner-result"] = __RUNNER_RESULT_MODULE__
stubs["./run-once"] = __RUN_ONCE_MODULE__

const Runner = __MODULE__

const function reset()
	check(activeScheduling == 0, "finished, failed, or abandoned run retained scheduling")
	check(livePatches.setupTiming == 0, "a run left setup timing patched")
	check(livePatches.packageRuntime == 0, "a run left the package runtime patched")
	check(livePatches.snapshot == 0, "a run left the snapshot mock patched")
	requireFails = false
	jestFails = {}
	jestParks = {}
	jestHangs = {}
	jestMissing = {}
	jestBanners = {}
	jestSawConfig = nil
	circusIsMissing = false
	armed = {}
	deferredMessages = {}
	flushedPrints = {}
	deferOutputDrain = false
end

const function configFor(project: string, budgetMs: number?)
	return {
		projects = { project },
		runnerCoverage = false,
		runnerPerTestCoverage = false,
		runnerTimeoutMs = budgetMs,
		runnerTiming = false,
	}
end

const function outputOf(entry)
	return HttpService:JSONDecode(entry.jestOutput)
end

const function messagesOf(entry)
	const decoded = if entry.gameOutput then HttpService:JSONDecode(entry.gameOutput) else {}
	const messages = {}
	for _, record in decoded do
		table.insert(messages, record.message)
	end

	return messages
end

const function has(messages, wanted: string): boolean
	for _, message in messages do
		if message == wanted then
			return true
		end
	end

	return false
end

const function hasPart(messages, wanted: string): boolean
	for _, message in messages do
		if string.find(message, wanted, 1, true) ~= nil then
			return true
		end
	end

	return false
end

const function runInThread(fn)
	const outcome = { done = false }
	const thread = coroutine.create(function()
		outcome.entries = fn()
		outcome.done = true
	end)

	const ok, err = coroutine.resume(thread)
	check(ok, `batch thread errored: {tostring(err)}`)
	return outcome
end

const function testEveryConfigGetsItsOwnEntry()
	reset()
	const entries = Runner.runProjects({}, { configFor("alpha"), configFor("beta") })

	check(#entries == 2, "T1: one entry per config")
	check(outputOf(entries[1]).value.project == "alpha", "T1: the first entry is the first config")
	check(outputOf(entries[2]).value.project == "beta", "T1: the second is the second")
	check(has(messagesOf(entries[1]), "jest:alpha"), "T1: each entry keeps its own output")
	check(not has(messagesOf(entries[1]), "jest:beta"), "T1: and none of the next config's")
end

const function testMissingCircusOnlyWarnsOnEveryBackend()
	reset()
	const armedEverything = outputOf(Runner.runProjects({}, { configFor("alpha") })[1])
	check(
		armedEverything.runner == nil or armedEverything.runner.hookCauses == nil,
		"a run whose hooks all arm carries no cause"
	)

	const rEngine = configFor("alpha")
	rEngine.runnerTestProgress = "progress:"
	const configs = { configFor("alpha"), rEngine }
	for _, config in configs do
		reset()
		circusIsMissing = true
		const entry = Runner.runProjects({}, { config })[1]
		const output = outputOf(entry)

		check(output.success == true, "a run with no jest-circus runs to completion")
		check(output.value.project == "alpha", "and returns Jest's result")
		check(
			#output.runner.hookCauses == 1 and output.runner.hookCauses[1] == NO_CIRCUS,
			"and carries the one plain cause of every hook that could not arm"
		)
		check(not hasPart(messagesOf(entry), "Warning"), "no warning goes to Game Output")
	end
end

const function testMissingCircusStopsPerTestCoverage()
	reset()
	circusIsMissing = true
	const config = configFor("alpha")
	config.runnerCoverage = true
	config.runnerPerTestCoverage = true
	const output = outputOf(Runner.runProjects({}, { config })[1])

	check(output.success == false, "per-test coverage with no jest-circus stops the run")
	check(
		tostring(output.err) == `Per-test coverage attribution failed: {NO_CIRCUS}`,
		`and names the missing package, got {tostring(output.err)}`
	)
end

const function testJestRejectionIsAFailureEnvelope()
	reset()
	jestFails.alpha = true
	const entries = Runner.runProjects({}, { configFor("alpha"), configFor("beta") })

	const failed = outputOf(entries[1])
	check(failed.success == false, "T2: the failing config reports a failure")
	check(
		string.find(tostring(failed.err), "jest exploded in alpha", 1, true) ~= nil,
		"T2: the cause travels with it"
	)
	check(failed.runner.abandon == nil, "T2: a run that failed on its own names no abandon reason")
	check(failed.runner.phase == "run", "T2: it names the phase it failed in")
	check(failed.runner.captureInstalled == true, "T2: and says its stdout was being watched")
	check(outputOf(entries[2]).success == true, "T2: the batch runs on past it")
end

const function testFailedRunCarriesItsCauses()
	reset()
	circusIsMissing = true
	sharedIsMissing = true
	jestFails.alpha = true
	const failed = outputOf(Runner.runProjects({}, { configFor("alpha") })[1])
	sharedIsMissing = false

	check(failed.success == false, "a run Jest rejected is a failure")
	check(
		table.concat(failed.runner.hookCauses, "; ")
			== `could not find Jest's jest-roblox-shared module; {NO_CIRCUS}`,
		`and carries the causes of hooks set up before and inside the guard, got {table.concat(
			failed.runner.hookCauses or {},
			"; "
		)}`
	)
end

const function testMissingJestFailsBeforeTheRun()
	reset()
	jestMissing.alpha = true
	const entries = Runner.runProjects({}, { configFor("alpha") })

	const failed = outputOf(entries[1])
	check(failed.success == false, "T3: a config with no Jest is a failure")
	check(has(messagesOf(entries[1]), "missing:alpha"), "T3: the lookup's warning is captured")
	check(failed.runner.phase == "resolveJest", "T3: it names the phase it never got past")
	check(failed.runner.captureInstalled == nil, "T3: and answers nothing about an unattempted tap")
end

const function testJestStdoutReachesBannerOutput()
	reset()
	jestBanners.alpha = "No tests found in alpha"
	jestFails.alpha = true
	const entries = Runner.runProjects({}, { configFor("alpha") })

	const records = HttpService:JSONDecode(entries[1].bannerOutput)
	check(#records == 1, "T3b: one record per write")
	check(records[1].message == "No tests found in alpha", "T3b: carrying what Jest wrote")

	sharedIsMissing = true
	const unwatched = Runner.runProjects({}, { configFor("alpha") })
	sharedIsMissing = false

	check(
		outputOf(unwatched[1]).runner.captureInstalled == false,
		"T3b: a tap that never went on is reported as such"
	)
end

const function testElapsedBudgetAbandonsOnlyItsConfig()
	reset()
	jestParks.alpha = true

	const outcome = runInThread(function()
		return Runner.runProjects({}, { configFor("alpha", 5000), configFor("beta", 5000) })
	end)

	check(not outcome.done, "T4: the batch waits while the config is within budget")

	elapse()
	jestParks.alpha = nil

	const entries = outcome.entries
	check(outcome.done, "T4: the elapsed budget resumes the batch")
	check(#entries == 2, "T4: the batch runs on past the abandoned config")

	const abandoned = outputOf(entries[1])
	check(abandoned.success == false, "T4: an abandoned config is a failure")
	check(abandoned.runner.abandon == "timeout", "T4: and the budget is what ended it")
	check(
		string.find(tostring(abandoned.err), "Timed out after 5s", 1, true) ~= nil,
		"T4: the failure names the budget"
	)
	check(
		string.find(
			tostring(abandoned.err),
			'Last test seen: "alpha wedges" in ReplicatedStorage/alpha.spec (running for',
			1,
			true
		) ~= nil,
		`T4: and the test it was in, got {tostring(abandoned.err)}`
	)
	check(outputOf(entries[2]).success == true, "T4: the next config still runs")
end

const function testRengineWithoutHostClockLeavesDeadlineToEngine()
	reset()
	jestParks.alpha = true
	const config = configFor("alpha", 5000)
	config.runnerTestProgress = "progress:"

	const outcome = runInThread(function()
		return Runner.runProjects({}, { config })
	end)

	check(not outcome.done, "the r-engine test runs and parks")
	elapse()
	check(not outcome.done, "an r-engine run without a host clock ignores the simulated deadline")

	deliverMessage(YIELD_WARNING, WARNING)
	check(outcome.done, "the infinite-yield warning still abandons the run")
end

const function testInfiniteYieldNamesTheTest()
	reset()
	jestHangs.alpha = true

	const entries = Runner.runProjects({}, { configFor("alpha") })

	const abandoned = outputOf(entries[1])
	check(abandoned.success == false, "T4b: a parked config is a failure")
	check(abandoned.runner.abandon == nil, "T4b: a yield is not the budget running out")
	check(
		string.find(tostring(abandoned.err), "Infinite yield detected", 1, true) ~= nil,
		"T4b: the failure names the yield"
	)
	check(
		string.find(
			tostring(abandoned.err),
			'Last test seen: "alpha wedges" in ReplicatedStorage/alpha.spec (running for',
			1,
			true
		) ~= nil,
		`T4b: and the test it was in, got {tostring(abandoned.err)}`
	)
end

const function testTheRecordLandsInTheAbandonedConfigsOutput()
	reset()
	jestParks.alpha = true

	const outcome = runInThread(function()
		return Runner.runProjects({}, { configFor("alpha", 5000), configFor("beta", 5000) })
	end)

	elapse()
	jestParks.alpha = nil

	const entries = outcome.entries
	const note = 'Last test seen: "alpha wedges" in ReplicatedStorage/alpha.spec'
	check(hasPart(flushedPrints, note), "T4c: the run still prints the record")
	check(
		hasPart(messagesOf(entries[1]), note),
		"T4c: the abandoned config's own Game Output carries it"
	)
	check(
		not hasPart(messagesOf(entries[2]), note),
		"T4c: and the config that ran next carries it nowhere"
	)
end

const function testNoteWithNoCaptureOpenDropsNothingLater()
	reset()
	const Capture = stubs["./game-output-capture"]
	const line = 'Last test seen: "gamma wedges" in ReplicatedStorage/gamma.spec'

	Capture.note(line)
	flushPrints()

	const stopCapture = Capture.start()
	emit(line, OUTPUT)
	const captured = stopCapture()

	check(captured ~= nil, "T4d: the later capture reported something")
	check(has(messagesOf({ gameOutput = captured }), line), "T4d: and kept its byte-identical line")
end

const function testWithinBudgetNamesNoReason()
	reset()
	const entries = Runner.runProjects({}, { configFor("alpha", 5000) })

	const decoded = outputOf(entries[1])
	check(decoded.success == true, "T5: the config passed")
	check(decoded.runner == nil, "T5: a config within budget names no abandon reason")
end

const function testDeferredOutputAtTheCaptureBoundary()
	reset()
	deferOutputDrain = true
	const outcome = runInThread(function()
		return Runner.runProjects({}, { configFor("alpha") }, {
			afterConfig = function()
				print("boundary print")
				warn("boundary warn")
			end,
		})
	end)

	check(not outcome.done, "Game Output waits for deferred delivery")
	print("after the flush marker")
	flushPrints()
	check(outcome.done and #armed == 0, "delivery completes the capture and cancels its deadline")
	const records = HttpService:JSONDecode(outcome.entries[1].gameOutput)
	check(
		records[2] and records[2].message == "boundary print" and records[2].messageType == 0,
		"the final deferred print reaches Game Output"
	)
	check(
		records[3] and records[3].message == "boundary warn" and records[3].messageType == 2,
		"the final deferred warning reaches Game Output"
	)
	check(#records == 3, "Game Output excludes messages delivered after the capture's marker")
end

const function testConcurrentCapturesIgnoreEveryFlushMarker()
	reset()
	deferOutputDrain = true
	const Capture = stubs["./game-output-capture"]
	const stopFirst = Capture.start()
	const stopSecond = Capture.start()
	print("shared output")

	const first = runInThread(stopFirst)
	const second = runInThread(stopSecond)
	const secondMarker = table.remove(deferredMessages)
	flushPrints()
	check(first.done and not second.done, "each capture waits for its own marker")
	emit(table.unpack(secondMarker))
	check(second.done, "the second marker completes the second capture")
	check(
		table.concat(messagesOf({ gameOutput = first.entries }), ",") == "shared output"
			and table.concat(messagesOf({ gameOutput = second.entries }), ",")
				== "shared output",
		"neither capture records its own marker or the other capture's marker"
	)
end

const function testMissingMarkerWarnsAndDisconnects()
	reset()
	deferOutputDrain = true
	const Capture = stubs["./game-output-capture"]
	const result = runInThread(Capture.start())

	check(
		not result.done and #armed == 1 and armed[1].seconds == 0.5,
		"the drain has a half-second deadline"
	)
	elapse()
	check(result.done and next(listeners) == nil, "expiry returns and disconnects the capture")
	const records = HttpService:JSONDecode(result.entries)
	check(
		#records == 1
			and records[1].messageType == 2
			and string.find(records[1].message, "Game output may be incomplete.", 1, true)
				~= nil,
		"expiry records a single warning about incomplete Game Output"
	)
end

const function testDisabledCaptureDoesNotDrain()
	reset()
	deferOutputDrain = true
	const config = configFor("alpha")
	config.runnerCaptureGameOutput = false
	const outcome = runInThread(function()
		return Runner.runProjects({}, { config }, {
			afterConfig = function()
				print("uncaptured")
			end,
		})
	end)

	check(outcome.done and #armed == 0, "a disabled capture returns without waiting")
	check(
		#deferredMessages == 1 and outcome.entries[1].gameOutput == "[]",
		"no flush marker is printed"
	)
end

const function testRunnerFlagsAreStripped()
	reset()
	Runner.runProjects({}, { configFor("alpha", 5000) })

	check(jestSawConfig ~= nil, "T6: Jest ran")
	check(jestSawConfig.runnerTiming == nil, "T6: the timing flag is stripped")
	check(jestSawConfig.runnerCoverage == nil, "T6: the coverage flag is stripped")
	check(jestSawConfig.runnerPerTestCoverage == nil, "T6: the attribution flag is stripped")
	check(jestSawConfig.runnerTimeoutMs == nil, "T6: the budget is stripped")
	check(jestSawConfig.runnerCaptureGameOutput == nil, "T6: the capture flag is stripped")
end

const function testHooksFireAroundEveryConfig()
	reset()
	jestFails.beta = true
	const calls = {}

	Runner.runProjects({}, { configFor("alpha"), configFor("beta") }, {
		beforeConfig = function(_cfg, index)
			table.insert(calls, `before:{index}`)
		end,
		afterConfig = function(_cfg, index)
			table.insert(calls, `after:{index}`)
		end,
	})

	check(
		table.concat(calls, ",") == "before:1,after:1,before:2,after:2",
		"T7: each config is bracketed by its own hooks, in order"
	)
end

const function testFailedInjectionStillCleansUp()
	reset()
	const cleaned = {}

	const entries = Runner.runProjects({}, { configFor("alpha") }, {
		beforeConfig = function()
			error("could not parent the stub", 0)
		end,
		afterConfig = function(_cfg, index)
			table.insert(cleaned, index)
		end,
	})

	check(#cleaned == 1, "T8: cleanup runs for a config whose injection failed")
	const reported = outputOf(entries[1])
	check(reported.success == false, "T8: the injection error is a failure")
	check(reported.runner.phase == "staging", "T8: and it failed while staging")
	check(
		string.find(tostring(reported.err), "could not parent the stub", 1, true) ~= nil,
		"T8: and it names what went wrong"
	)
end

const function testFailedCleanupDoesNotEndTheBatch()
	reset()
	const entries = Runner.runProjects({}, { configFor("alpha"), configFor("beta") }, {
		afterConfig = function()
			error("teardown exploded", 0)
		end,
	})

	check(#entries == 2, "T9: a throwing cleanup stops neither config")
	check(outputOf(entries[1]).success == true, "T9: the first config is still reported")
	check(outputOf(entries[2]).success == true, "T9: and so is the second")
end

const function testFailedRunsUnpatch()
	reset()
	jestFails.alpha = true
	Runner.runProjects({}, { configFor("alpha") })
	check(livePatches.setupTiming == 0, "T10: a Jest rejection unpatches setup timing")
	check(livePatches.packageRuntime == 0, "T10: a Jest rejection unpatches the package runtime")

	reset()
	requireFails = true
	const entries = Runner.runProjects({}, { configFor("alpha") })
	const failed = outputOf(entries[1])
	check(livePatches.snapshot == 0, "T10: a failed require(Jest) unpatches the snapshot mock")
	check(failed.success == false, "T10: and reports a failure envelope")
	check(failed.runner.phase == "resolveJest", "T10: in the phase it died in")
end

const function testNoProjectsIsRefused()
	reset()
	const config = configFor("alpha")
	config.projects = {}
	jestMissing.alpha = nil
	const entries = Runner.runProjects({}, { config })

	const failed = outputOf(entries[1])
	check(failed.success == false, "T11: an empty project list fails")
	check(
		string.find(tostring(failed.err), "No projects configured", 1, true) ~= nil,
		`T11: and says why, got {tostring(failed.err)}`
	)
end

testEveryConfigGetsItsOwnEntry()
testMissingCircusOnlyWarnsOnEveryBackend()
testMissingCircusStopsPerTestCoverage()
testJestRejectionIsAFailureEnvelope()
testFailedRunCarriesItsCauses()
testMissingJestFailsBeforeTheRun()
testJestStdoutReachesBannerOutput()
testElapsedBudgetAbandonsOnlyItsConfig()
testRengineWithoutHostClockLeavesDeadlineToEngine()
testInfiniteYieldNamesTheTest()
testTheRecordLandsInTheAbandonedConfigsOutput()
testNoteWithNoCaptureOpenDropsNothingLater()
testDeferredOutputAtTheCaptureBoundary()
testConcurrentCapturesIgnoreEveryFlushMarker()
testMissingMarkerWarnsAndDisconnects()
testDisabledCaptureDoesNotDrain()
testWithinBudgetNamesNoReason()
testRunnerFlagsAreStripped()
testHooksFireAroundEveryConfig()
testFailedInjectionStillCleansUp()
testFailedCleanupDoesNotEndTheBatch()
testFailedRunsUnpatch()
testNoProjectsIsRefused()

reset()
check(activeScheduling == 0, "final run retained scheduling")
writeStdout("ALL OK")
