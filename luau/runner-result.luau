--!strict
const CooperativeScheduler = require("./cooperative-scheduler")
const Envelope = require("./envelope")
const GameOutputCapture = require("./game-output-capture")
const HookPolicy = require("./hook-policy")
const JestPackages = require("./jest-packages")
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
	hookCauses: HookPolicy.Causes?,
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
	hookCauses: HookPolicy.Causes?,
	phase: Phase?,
}

export type RunnerFields = {
	abandon: Abandon?,
	captureInstalled: boolean?,
	code: string?,
	coverage: PerTestCoverage.HitTable?,
	hookCauses: HookPolicy.Causes?,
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

type HookModules = {
	circusState: ModuleScript,
	runtimeClass: unknown,
}

const function hookModules(packages: JestPackages.Packages): HookModules
	return {
		circusState = JestPackages.circusState(packages),
		runtimeClass = (require :: (unknown) -> unknown)(JestPackages.runtime(packages)),
	}
end

const function matcherStateGetter(
	packages: JestPackages.Packages
): ((Instance) -> unknown) -> LastSeen.MatcherState
	const expectModule = JestPackages.expect(packages)
	return function(requireInternal)
		return (requireInternal(expectModule) :: {
			getState: () -> LastSeen.MatcherState,
		}).getState()
	end
end

const function armPerTestCoverage(
	packages: JestPackages.Packages,
	hits: PerTestCoverage.HitTable
): PerTestCoverage.Installation
	const ok, installation = pcall(function()
		const hooks = hookModules(packages)

		return PerTestCoverage.arm({
			circusState = hooks.circusState,
			getCoverage = function()
				return hits
			end,
			getMatcherState = matcherStateGetter(packages),
			runtimeClass = hooks.runtimeClass,
		})
	end)
	if not ok then
		error(`Per-test coverage attribution failed: {installation}`, 0)
	end

	return installation
end

function module.beginLastSeen(packages: JestPackages.Packages): LastSeen.Watch
	const armed, watch = pcall(function()
		const hooks = hookModules(packages)

		return LastSeen.arm({
			circusState = hooks.circusState,
			getMatcherState = matcherStateGetter(packages),
			now = os.clock,
			runtimeClass = hooks.runtimeClass,
		})
	end)

	return if armed then watch else LastSeen.unarmed(tostring(watch))
end

function module.beginScheduling(packages: JestPackages.Packages): () -> string?
	const hooks = hookModules(packages)
	return CooperativeScheduler.arm({
		circusState = hooks.circusState,
		runtimeClass = hooks.runtimeClass,
		now = os.clock,
		yield = function()
			task.wait()
		end,
		cancel = task.cancel,
	})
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
function module.beginCoverage(
	packages: JestPackages.Packages,
	options: CoverageOptions
): CoverageState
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
		perTest = if options.perTest then armPerTestCoverage(packages, hits) else nil,
	}
end

const CIRCULAR = "[Circular]"
const MULTIPLE = "[Multiple]"

const function rawCopy(source: { [unknown]: unknown }): { [unknown]: unknown }
	const copy = {}
	for key, child in next, source do
		copy[key] = child
	end

	return copy
end

const function encodableKey(key: unknown): number | string
	return if type(key) == "string" or type(key) == "number" then key else `[{typeof(key)}]`
end

const function encodable(value: unknown, ancestors: { [unknown]: true }): unknown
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
		const safeKey = encodableKey(key)
		const safe = encodable(child, ancestors)
		if safe ~= child or safeKey ~= key then
			const target = copy or rawCopy(source)
			target[key] = nil
			target[safeKey] = if target[safeKey] ~= nil then MULTIPLE else safe
			copy = target
		end
	end

	ancestors[value] = nil
	return copy or value
end

const function reportedCauses(causes: HookPolicy.Causes?): HookPolicy.Causes?
	return if causes ~= nil and #causes > 0 then causes else nil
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

	runner.hookCauses = reportedCauses(dimensions.hookCauses)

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
		value = encodable(value, {}),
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
		hookCauses = reportedCauses(dimensions.hookCauses),
		phase = dimensions.phase,
	}
	if next((fields :: unknown) :: { [string]: unknown }) then
		payload.runner = fields
	end

	return payload
end

return module
