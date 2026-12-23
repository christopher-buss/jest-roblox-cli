--!strict
const CooperativeScheduler = require("./cooperative-scheduler")
const Envelope = require("./envelope")
const GameOutputCapture = require("./game-output-capture")
const InstanceResolver = require("./instance-resolver")
const LastSeen = require("./last-seen")
const PerTestCoverage = require("./per-test-coverage")
const Protocol = require("./protocol")

export type CoverageState = {
	hits: PerTestCoverage.HitTable?,
	inherited: { [string]: true }?,
	perTest: PerTestCoverage.Installation?,
}

export type CoverageOptions = {
	coverage: boolean?,
	perTest: boolean?,
}

export type Dimensions = {
	coverage: CoverageState?,
	setupSeconds: number?,
	snapshotWrites: { [string]: string }?,
	timing: { [string]: number }?,
}

export type Abandon = "timeout"

export type Phase = string

export type FailureDimensions = {
	abandon: Abandon?,
	captureInstalled: boolean?,
	code: string?,
	phase: Phase?,
}

export type RunnerFields = {
	abandon: Abandon?,
	captureInstalled: boolean?,
	code: string?,
	coverage: PerTestCoverage.HitTable?,
	perTestCoverage: { PerTestCoverage.Record }?,
	phase: Phase?,
	setup: number?,
	snapshotWrites: { [string]: string }?,
	timing: { [string]: number }?,
}

export type Payload = {
	err: unknown,
	runner: RunnerFields?,
	success: boolean,
	value: unknown,
}

const module = {}

const function findCircusState(circusModule: Instance): ModuleScript
	const state = InstanceResolver.findCircusModule(circusModule, "state")
	assert(
		state and state:IsA("ModuleScript"),
		"jest-circus exposes no circus/state module to register the coverage hook on"
	)

	return state :: ModuleScript
end

type HookModules = {
	circusState: ModuleScript,
	getMatcherState: () -> LastSeen.MatcherState,
	runtimeClass: unknown,
}

-- Never memoized: a cache would answer for a torn-down jest clone.
const function resolveHookModules(jestModule: ModuleScript): HookModules
	const circusModule = InstanceResolver.findSiblingPackageWithChild(
		jestModule,
		{ child = "circus", names = { "JestCircus", "jest-circus" } }
	)
	const expectModule = InstanceResolver.findSiblingPackage(jestModule, "Expect", "expect")
	const runtimeModule =
		InstanceResolver.findSiblingPackage(jestModule, "JestRuntime", "jest-runtime")
	assert(
		circusModule and expectModule and runtimeModule,
		"could not resolve the jest-circus / Expect / jest-runtime packages"
	)

	return {
		circusState = findCircusState(circusModule),
		getMatcherState = ((require :: (unknown) -> unknown)(expectModule) :: {
			getState: () -> LastSeen.MatcherState,
		}).getState,
		runtimeClass = (require :: (unknown) -> unknown)(runtimeModule),
	}
end

-- Not pcall-guarded: a silent attribution failure reads as a real answer.
const function armPerTestCoverage(
	jestModule: ModuleScript,
	hits: PerTestCoverage.HitTable
): PerTestCoverage.Installation
	const hooks = resolveHookModules(jestModule)

	return PerTestCoverage.arm({
		circusState = hooks.circusState,
		getCoverage = function()
			return hits
		end,
		getMatcherState = hooks.getMatcherState,
		runtimeClass = hooks.runtimeClass,
	})
end

function module.beginLastSeen(jestModule: ModuleScript): LastSeen.Watch
	const armed, watch = pcall(function()
		const hooks = resolveHookModules(jestModule)

		return LastSeen.arm({
			circusState = hooks.circusState,
			getMatcherState = hooks.getMatcherState,
			now = os.clock,
			runtimeClass = hooks.runtimeClass,
		})
	end)

	return if armed then watch else LastSeen.unarmed(tostring(watch))
end

function module.beginScheduling(jestModule: ModuleScript): () -> string?
	const ok, result = pcall(function()
		const hooks = resolveHookModules(jestModule)
		return CooperativeScheduler.arm({
			circusState = hooks.circusState,
			runtimeClass = hooks.runtimeClass,
			now = os.clock,
			yield = function()
				task.wait()
			end,
			cancel = task.cancel,
		})
	end)
	if ok then
		return result
	end

	local failure: string? = tostring(result)
	return function()
		const message = failure
		failure = nil
		return message
	end
end

function module.finishScheduling(stop: (() -> string?)?)
	if stop == nil then
		return
	end

	const failure = stop()
	if failure ~= nil then
		GameOutputCapture.note(`Warning: cooperative test scheduling unavailable: {failure}`)
	end
end

function module.noteAbandon(watch: LastSeen.Watch?): string
	const note = LastSeen.describe(watch)
	GameOutputCapture.note(note)
	return note
end

const function hasHits(counts: { [number]: unknown }): boolean
	for _, count in counts do
		if
			if type(count) == "table" then hasHits(count :: { [number]: unknown }) else count ~= 0
		then
			return true
		end
	end

	return false
end

const function reportedHits(
	hits: PerTestCoverage.HitTable,
	inherited: { [string]: true }?
): PerTestCoverage.HitTable
	if inherited == nil then
		return hits
	end

	const reported: PerTestCoverage.HitTable = {}
	for fileKey, file in hits do
		if not inherited[fileKey] or hasHits(file :: { [number]: unknown }) then
			reported[fileKey] = file
		end
	end

	return reported
end

const function zeroCounts(counts: { [number]: unknown })
	for index, count in counts do
		if type(count) == "table" then
			zeroCounts(count :: { [number]: unknown })
		else
			counts[index] = 0
		end
	end
end

-- Call immediately before `Jest.runCLI`: it resets the global probe sink.
function module.beginCoverage(jestModule: ModuleScript, options: CoverageOptions): CoverageState
	-- Before the early return: the hook patch outlives the run that armed it.
	PerTestCoverage.disarm()

	if not options.coverage then
		return {}
	end

	const existing = _G[Protocol.coverage.global]
	const hits: PerTestCoverage.HitTable = if type(existing) == "table" then existing else {}
	const inherited: { [string]: true } = {}
	for fileKey, file in hits :: { [string]: { [string]: { [number]: unknown } } } do
		inherited[fileKey] = true
		for _, bucket in file do
			zeroCounts(bucket)
		end
	end

	_G[Protocol.coverage.global] = hits

	return {
		hits = hits,
		inherited = inherited,
		perTest = if options.perTest then armPerTestCoverage(jestModule, hits) else nil,
	}
end

const CIRCULAR = "[Circular]"

const function rawCopy(source: { [unknown]: unknown }): { [unknown]: unknown }
	const copy = {}
	for key, child in next, source do
		copy[key] = child
	end

	return copy
end

const function acyclic(value: unknown, ancestors: { [unknown]: true }): unknown
	if type(value) ~= "table" then
		return value
	end

	if ancestors[value] then
		return CIRCULAR
	end

	ancestors[value] = true
	const source = value :: { [unknown]: unknown }
	local copy: { [unknown]: unknown }? = nil
	for key, child in next, source do
		const safe = acyclic(child, ancestors)
		if safe ~= child then
			const target = copy or rawCopy(source)
			target[key] = safe
			copy = target
		end
	end

	ancestors[value] = nil
	return copy or value
end

function module.build(value: unknown, dimensions: Dimensions): Payload
	const runner: RunnerFields = {}

	const coverage = dimensions.coverage
	const hits = if coverage then coverage.hits else nil
	if hits ~= nil then
		runner.coverage = reportedHits(hits, (coverage :: CoverageState).inherited)

		-- Raised here: a throw inside jest's per-file setup fails one file only.
		const perTest = (coverage :: CoverageState).perTest
		if perTest then
			const failure = perTest.failure
			if failure ~= nil then
				error(`Per-test coverage attribution failed: {failure}`, 0)
			end

			if #perTest.records > 0 then
				runner.perTestCoverage = perTest.records
			end
		end
	end

	const setupSeconds = dimensions.setupSeconds
	if setupSeconds ~= nil and setupSeconds > 0 then
		runner.setup = setupSeconds
	end

	const snapshotWrites = dimensions.snapshotWrites
	if snapshotWrites ~= nil and next(snapshotWrites) then
		runner.snapshotWrites = snapshotWrites
	end

	runner.timing = dimensions.timing

	const payload: Payload = {
		success = true,
		value = acyclic(value, {}),
	}

	if next((runner :: unknown) :: { [string]: unknown }) then
		payload.runner = runner
	end

	return payload
end

function module.fail(err: unknown, dimensions: FailureDimensions?): Payload
	const payload = Envelope.failure(err) :: Payload

	if dimensions == nil then
		return payload
	end

	const fields: RunnerFields = {
		abandon = dimensions.abandon,
		captureInstalled = dimensions.captureInstalled,
		code = dimensions.code,
		phase = dimensions.phase,
	}
	if next((fields :: unknown) :: { [string]: unknown }) then
		payload.runner = fields
	end

	return payload
end

return module
