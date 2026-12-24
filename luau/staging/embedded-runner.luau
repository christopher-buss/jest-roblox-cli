--!strict
const HttpService = game:GetService("HttpService")
const MemoryStoreService = game:GetService("MemoryStoreService")

const Bail = require("./bail")
const GameOutputCapture = require("../game-output-capture")
const Materializer = require("./materializer")
const PromiseError = require("../promise-error")
const ResultBudget = require("./result-budget")
const RunOnce = require("../run-once")
const RunnerResult = require("../runner-result")

const Protocol = require("../protocol")
const DEFAULT_QUEUE_TTL_SECONDS = Protocol.limits.queueTtlSeconds
const ENTRY_KEY_SEPARATOR = Protocol.envelope.entryKeySeparator

const REQUEUE_PRIORITY = 1

const REQUEUE_ATTEMPTS = 3
const REQUEUE_BACKOFF_SECONDS = 0.5

export type EntryPayload = {
	config: RunOnce.Config,
	pkg: string,
	project: string,
}

export type Payload = {
	bail: boolean?,
	bailMapId: string?,
	entries: { EntryPayload },
	invisibilityWindowSeconds: number?,
	queueId: string?,
	queueTtlSeconds: number?,
	resultBudgetBytes: number?,
	sortedMapId: string?,
	streamingTtlSeconds: number?,
}

export type RunOutcome = {
	bailed: boolean,
	deferred: boolean,
}

type StopReason = "bailed" | "deferred"

type Run = {
	bail: Bail.State,
	budget: ResultBudget.Tracker,
	payload: Payload,
	results: { ResultEntry },
}

type QueueItem = {
	pkg: string,
	project: string,
}

export type ResultEntry = {
	bannerOutput: string?,
	elapsedMs: number,
	gameOutput: string?,
	jestOutput: string,
	jobIndex: number?,
	pkg: string,
	project: string,
	timedOut: boolean?,
}

type StreamingSummary = {
	elapsedMs: number,
	numFailedTests: number,
	numPassedTests: number,
	numPendingTests: number,
	pkg: string,
	project: string,
	success: boolean,
}

const function buildSummary(result: ResultEntry): StreamingSummary
	const summary: StreamingSummary = {
		pkg = result.pkg,
		project = result.project,
		elapsedMs = result.elapsedMs,
		numFailedTests = 0,
		numPassedTests = 0,
		numPendingTests = 0,
		success = false,
	}

	const parseOk, parsed = pcall(function()
		return HttpService:JSONDecode(result.jestOutput)
	end)
	if not parseOk or type(parsed) ~= "table" or parsed.success ~= true then
		return summary
	end

	const inner = parsed.value
	if type(inner) ~= "table" then
		return summary
	end

	summary.numFailedTests = tonumber(inner.numFailedTests) or 0
	summary.numPassedTests = tonumber(inner.numPassedTests) or 0
	summary.numPendingTests = tonumber(inner.numPendingTests) or 0
	summary.success = inner.success == true
	return summary
end

-- SortedMap items cap at 32 KB, so stream the summary only.
const function streamResult(summary: StreamingSummary, sortedMapId: string?, ttlSeconds: number?)
	if sortedMapId == nil or sortedMapId == "" then
		return
	end

	-- The task also returns every result, so a lost stream entry must not end it.
	pcall(function()
		const map = MemoryStoreService:GetSortedMap(sortedMapId)
		const ttl = ttlSeconds or DEFAULT_QUEUE_TTL_SECONDS
		map:SetAsync(summary.pkg .. ENTRY_KEY_SEPARATOR .. summary.project, summary, ttl)
	end)
end

const function summarize(run: Run, result: ResultEntry): StreamingSummary?
	const sortedMapId = run.payload.sortedMapId
	const isStreaming = sortedMapId ~= nil and sortedMapId ~= ""
	if not isStreaming and not Bail.isEnabled(run.bail) then
		return nil
	end

	return buildSummary(result)
end

const function publishEntry(run: Run, result: ResultEntry)
	const summary = summarize(run, result)
	if summary ~= nil then
		const payload = run.payload
		streamResult(summary, payload.sortedMapId, payload.streamingTtlSeconds)
		Bail.observe(run.bail, summary.success)
	end
end

const function stageFailure(entry: EntryPayload, err: unknown, elapsedMs: number): ResultEntry
	return {
		pkg = entry.pkg,
		project = entry.project,
		jobIndex = entry.config.runnerJobIndex,
		elapsedMs = elapsedMs,
		jestOutput = HttpService:JSONEncode(
			RunnerResult.fail(PromiseError.normalize(err), { phase = Protocol.phases.Staging })
		),
	}
end

type EntryContext = {
	hosted: boolean,
	hostElapsedSeconds: (() -> number)?,
	prevPkg: string?,
}

const function executeEntry(
	callingScript: LuaSourceContainer,
	entry: EntryPayload,
	context: EntryContext
): (ResultEntry, string?)
	const hosted, prevPkg = context.hosted, context.prevPkg
	const changingPackage = entry.pkg ~= prevPkg

	-- Tear down the previous package before this entry's capture opens.
	local resetOk: boolean, resetErr: unknown = true, nil
	if changingPackage and prevPkg ~= nil then
		resetOk, resetErr = pcall(Materializer.reset)
	end

	const outcome = RunOnce.runEntry(callingScript, entry.config, {
		capture = not hosted,
		hostElapsedSeconds = context.hostElapsedSeconds,
		-- Reset inside this package's capture window, before it closes.
		cleanUp = function(run: RunOnce.Outcome?)
			if run ~= nil and run.timedOut and not hosted then
				Materializer.reset()
			end
		end,
		stage = function()
			if not resetOk then
				error(resetErr, 0)
			end

			if changingPackage then
				Materializer.materialize(entry.pkg)
			end
		end,
	})

	const result: ResultEntry = {
		pkg = entry.pkg,
		project = entry.project,
		jobIndex = entry.config.runnerJobIndex,
		elapsedMs = outcome.elapsedMs,
		jestOutput = outcome.jestOutput,
		gameOutput = outcome.gameOutput,
		bannerOutput = outcome.bannerOutput,
		timedOut = if outcome.timedOut then true else nil,
	}

	return result, if outcome.timedOut then nil else entry.pkg
end

const function retireRead(queue: MemoryStoreQueue, removeId: string)
	-- An unretired read returns to the queue; it must not end the task.
	pcall(function()
		queue:RemoveAsync(removeId)
	end)
end

const function requeueRead(queue: MemoryStoreQueue, item: QueueItem, ttlSeconds: number): boolean
	for attempt = 1, REQUEUE_ATTEMPTS do
		const added = pcall(function()
			queue:AddAsync(item, ttlSeconds, REQUEUE_PRIORITY)
		end)
		if added then
			return true
		end

		if attempt < REQUEUE_ATTEMPTS then
			task.wait(REQUEUE_BACKOFF_SECONDS * 2 ^ (attempt - 1))
		end
	end

	return false
end

const function resolveSignalMap(payload: Payload): Bail.SignalMap?
	const bailMapId = payload.bailMapId
	if bailMapId == nil or bailMapId == "" then
		return nil
	end

	const ok, map = pcall(function()
		return MemoryStoreService:GetSortedMap(bailMapId)
	end)

	return if ok then (map :: unknown) :: Bail.SignalMap else nil
end

-- Bail first: a deferral asks the CLI for a new task; a bail asks for none.
const function stopReason(run: Run): StopReason?
	if Bail.shouldStop(run.bail) then
		return "bailed"
	end

	if ResultBudget.shouldStop(run.budget) then
		return "deferred"
	end

	return nil
end

const function newRun(payload: Payload, bail: Bail.State): Run
	return {
		bail = bail,
		budget = ResultBudget.new(payload.resultBudgetBytes),
		payload = payload,
		results = {},
	}
end

const function toOutcome(stop: StopReason?): RunOutcome
	return { bailed = stop == "bailed", deferred = stop == "deferred" }
end

-- Measure before commit: past Open Cloud's 4 MiB cap the whole task is lost.
const function commitEntry(run: Run, result: ResultEntry): boolean
	const measured = ResultBudget.measure(result)
	if not ResultBudget.fits(run.budget, measured) then
		return false
	end

	publishEntry(run, result)
	table.insert(run.results, result)
	ResultBudget.add(run.budget, measured)
	return true
end

export type FanOut = (entries: { EntryPayload }) -> { ResultEntry }

export type EmbeddedHooks = {
	fanOut: FanOut?,
	hostElapsedSeconds: (() -> number)?,
}

const function packageBatches(entries: { EntryPayload }): { { EntryPayload } }
	const batches: { { EntryPayload } } = {}
	local current: { EntryPayload }? = nil
	for _, entry in entries do
		if current == nil or current[1].pkg ~= entry.pkg then
			current = {}
			table.insert(batches, current :: { EntryPayload })
		end

		table.insert(current :: { EntryPayload }, entry)
	end

	return batches
end

const function runPackage(
	entries: { EntryPayload },
	options: { fanOut: FanOut, resetErr: unknown, resetOk: boolean }
): { ResultEntry }
	const t0 = os.clock()
	const stopCapture = GameOutputCapture.start()
	local stageOk, stageErr = options.resetOk, options.resetErr
	if stageOk then
		stageOk, stageErr = pcall(Materializer.materialize, entries[1].pkg)
	end

	local results: { ResultEntry } = {}
	if stageOk then
		results = options.fanOut(entries)
	else
		const elapsedMs = math.floor((os.clock() - t0) * 1000)
		for _, entry in entries do
			table.insert(results, stageFailure(entry, stageErr, elapsedMs))
		end
	end

	results[1].gameOutput = stopCapture()
	return results
end

const function runFannedOut(payload: Payload, fanOut: FanOut): ({ ResultEntry }, RunOutcome)
	const run = newRun(payload, Bail.new({ enabled = payload.bail }))
	local stop: StopReason? = nil
	local resetOk: boolean, resetErr: unknown = true, nil

	for _, entries in packageBatches(payload.entries) do
		stop = stopReason(run)
		if stop ~= nil then
			break
		end

		const results =
			runPackage(entries, { fanOut = fanOut, resetErr = resetErr, resetOk = resetOk })
		resetOk, resetErr = pcall(Materializer.reset)

		for _, result in results do
			if not commitEntry(run, result) then
				stop = "deferred"
				break
			end
		end

		if stop ~= nil then
			break
		end
	end

	return run.results, toOutcome(stop)
end

const module = {}

function module.largestPackageSize(entries: { EntryPayload }): number
	local largest = 0
	for _, batch in packageBatches(entries) do
		largest = math.max(largest, #batch)
	end

	return largest
end

function module.runStagedEntry(callingScript: LuaSourceContainer, entry: EntryPayload): ResultEntry
	return (executeEntry(callingScript, entry, { hosted = true, prevPkg = entry.pkg }))
end

function module.runEmbedded(
	callingScript: LuaSourceContainer,
	payload: Payload,
	hooks: EmbeddedHooks?
): ({ ResultEntry }, RunOutcome)
	const fanOut = if hooks then hooks.fanOut else nil
	if fanOut ~= nil then
		return runFannedOut(payload, fanOut)
	end

	const run = newRun(payload, Bail.new({ enabled = payload.bail }))
	local prevPkg: string? = nil
	local stop: StopReason? = nil

	for _, entry in payload.entries do
		stop = stopReason(run)
		if stop ~= nil then
			break
		end

		const result, stagedPkg = executeEntry(callingScript, entry, {
			hostElapsedSeconds = if hooks then hooks.hostElapsedSeconds else nil,
			hosted = false,
			prevPkg = prevPkg,
		})
		prevPkg = stagedPkg

		if not commitEntry(run, result) then
			stop = "deferred"
			break
		end
	end

	if prevPkg ~= nil then
		Materializer.reset()
	end

	return run.results, toOutcome(stop)
end

function module.runWorkStealing(
	callingScript: LuaSourceContainer,
	payload: Payload
): ({ ResultEntry }, RunOutcome)
	const queueId = payload.queueId :: string
	const invisibility = payload.invisibilityWindowSeconds or 90

	const entryByKey: { [string]: EntryPayload } = {}
	for _, entry in payload.entries do
		entryByKey[entry.pkg .. ENTRY_KEY_SEPARATOR .. entry.project] = entry
	end

	const queue = MemoryStoreService:GetQueue(queueId, invisibility)
	const run = newRun(
		payload,
		Bail.new({
			enabled = payload.bail,
			map = resolveSignalMap(payload),
			ttlSeconds = payload.streamingTtlSeconds,
		})
	)
	local prevPkg: string? = nil
	local stop: StopReason? = nil

	while true do
		-- Before reading: an unread item stays visible to sibling tasks.
		stop = stopReason(run)
		if stop ~= nil then
			break
		end

		const readOk, items, removeId = pcall(function()
			return queue:ReadAsync(1, false, 0)
		end)

		if not readOk then
			warn(`[work-stealing] ReadAsync failed: {tostring(items)}`)
			break
		end

		if items == nil or #items == 0 then
			break
		end

		const item = items[1] :: QueueItem
		const key = item.pkg .. ENTRY_KEY_SEPARATOR .. item.project
		const entry = entryByKey[key]
		if entry == nil then
			retireRead(queue, removeId)
			continue
		end

		const result, stagedPkg =
			executeEntry(callingScript, entry, { hosted = false, prevPkg = prevPkg })
		prevPkg = stagedPkg

		if not commitEntry(run, result) then
			stop = "deferred"
			-- Put back before the read is retired, so a task that dies between
			-- the two leaves a duplicate, not a lost package.
			const ttl = payload.queueTtlSeconds or DEFAULT_QUEUE_TTL_SECONDS
			if requeueRead(queue, item, ttl) then
				retireRead(queue, removeId)
			end

			break
		end

		retireRead(queue, removeId)
	end

	if prevPkg ~= nil then
		Materializer.reset()
	end

	return run.results, toOutcome(stop)
end

return module
