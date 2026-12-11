--!strict
const HttpService = game:GetService("HttpService")

const CircusStateRelease = require("./circus-state-release")
const GameOutputCapture = require("./game-output-capture")
const InfiniteYield = require("./infinite-yield")
const InstanceResolver = require("./instance-resolver")
const InterceptWriteable = require("./intercept-writeable")
const LastSeen = require("./last-seen")
const PhaseTiming = require("./phase-timing")
const ProcessCapture = require("./process-capture")
const PromiseError = require("./promise-error")
const Protocol = require("./protocol")
const RunnerError = require("./runner-error")
const RunnerResult = require("./runner-result")
const SetupTiming = require("./setup-timing")
const SnapshotPatch = require("./snapshot-patch")

type CapturedMessage = InterceptWriteable.CapturedMessage

export type Config = {
	jestPath: string?,
	projects: { string }?,
	setupFiles: { string }?,
	setupFilesAfterEnv: { string }?,
	runnerCaptureGameOutput: boolean?,
	runnerCoverage: boolean?,
	runnerJobIndex: number?,
	runnerPerTestCoverage: boolean?,
	runnerTimeoutMs: number?,
	runnerTiming: boolean?,
	[string]: any,
}

export type Progress = {
	captureInstalled: boolean?,
	phase: string,
}

export type Outcome = {
	bannerOutput: string?,
	jestOutput: string,
	timedOut: boolean,
}

export type EntryHooks = {
	capture: boolean,
	cleanUp: ((outcome: Outcome?) -> ())?,
	stage: (() -> ())?,
}

export type EntryOutcome = {
	bannerOutput: string?,
	elapsedMs: number,
	gameOutput: string?,
	jestOutput: string,
	timedOut: boolean,
}

const module = {}

local function resolvePaths(paths: { string }?): { Instance }?
	if paths == nil or #paths == 0 then
		return paths :: any
	end

	const resolved = {}
	for _, path in paths do
		table.insert(resolved, InstanceResolver.findInstance(path))
	end

	return resolved
end

local function encodeBanner(capturedMessages: { CapturedMessage }): string?
	if #capturedMessages == 0 then
		return nil
	end

	const ok, encoded = pcall(function()
		return HttpService:JSONEncode(capturedMessages)
	end)

	return if ok then encoded else nil
end

function module.run(callingScript: LuaSourceContainer, config: Config, progress: Progress): Outcome
	config = table.clone(config)
	const t0 = os.clock()
	const timingEnabled = config.runnerTiming == true
	const budgetMs = config.runnerTimeoutMs
	const runnerCoverage = config.runnerCoverage
	const runnerPerTestCoverage = config.runnerPerTestCoverage

	progress.phase = Protocol.phases.ResolveJest
	const t_findJest0 = os.clock()
	const findOk, jestModule = pcall(InstanceResolver.getJest, config)
	const t_findJest = os.clock()
	if not findOk then
		return {
			jestOutput = HttpService:JSONEncode(
				RunnerResult.fail(PromiseError.normalize(jestModule), {
					code = RunnerError.codeOf(jestModule),
					phase = progress.phase,
				})
			),
			timedOut = false,
		}
	end

	for _, key in Protocol.runner.keys do
		config[key] = nil
	end


	-- Before `require(Jest)`, so Jest captures the mock; all later steps sit in
	-- the guard so the unpatches run, or the next run saves this mock as original.
	const snapshotWrites: { [string]: string } = {}
	const t_patchSnapshot0 = os.clock()
	const patchState = SnapshotPatch.patch(jestModule, snapshotWrites)
	CircusStateRelease.patch(jestModule)
	const t_patchSnapshot = os.clock()

	const capturedMessages: { CapturedMessage } = {}
	const restoreCapture = ProcessCapture.install(jestModule, capturedMessages)
	progress.captureInstalled = restoreCapture ~= nil

	local pending: any = nil
	local lastSeen: LastSeen.Watch? = nil
	local stopScheduling: (() -> string?)? = nil
	local setupTimingState: SetupTiming.PatchState? = nil

	const ok, value, abandonCode = InfiniteYield.guard(function()
		const t_requireJest0 = os.clock()
		const Jest = (require :: any)(jestModule)
		const t_requireJest = os.clock()

		progress.phase = Protocol.phases.ResolveProjects
		const t_resolveProjects0 = os.clock()
		const projects = config.projects
		if projects == nil or #projects == 0 then
			RunnerError.raise(
				Protocol.errorCodes.NoProjects,
				"No projects configured. Set 'projects' in jest.config.ts."
			)
		end

		const projectInstances = resolvePaths(projects)
		config.projects = {}
		const t_resolveProjects = os.clock()

		const t_resolveSetupFiles0 = os.clock()
		config.setupFiles = resolvePaths(config.setupFiles) :: any
		config.setupFilesAfterEnv = resolvePaths(config.setupFilesAfterEnv) :: any
		const t_resolveSetupFiles = os.clock()

		setupTimingState = SetupTiming.patch(
			jestModule,
			config.setupFiles :: any,
			config.setupFilesAfterEnv :: any
		)

		progress.phase = Protocol.phases.Run
		stopScheduling = RunnerResult.beginScheduling(jestModule)
		lastSeen = RunnerResult.beginLastSeen(jestModule)
		const coverage = RunnerResult.beginCoverage(jestModule, {
			coverage = runnerCoverage,
			perTest = runnerPerTestCoverage,
		})


		const t_jestRunCLI0 = os.clock()
		const runOk, result = pcall(function()
			pending = Jest.runCLI(callingScript, config, projectInstances)
			return pending:expect()
		end)
		const t_jestRunCLI = os.clock()


		if not runOk then
			error(result, 0)
		end


		return HttpService:JSONEncode(RunnerResult.build(result.results, {
			coverage = coverage,
			setupSeconds = SetupTiming.getSeconds(setupTimingState),
			snapshotWrites = snapshotWrites,
			timing = PhaseTiming.build(timingEnabled, {
				{ name = "findJest", seconds = t_findJest - t_findJest0 },
				{ name = "patchSnapshot", seconds = t_patchSnapshot - t_patchSnapshot0 },
				{ name = "requireJest", seconds = t_requireJest - t_requireJest0 },
				{ name = "resolveProjects", seconds = t_resolveProjects - t_resolveProjects0 },
				{
					name = "resolveSetupFiles",
					seconds = t_resolveSetupFiles - t_resolveSetupFiles0,
				},
				{ name = "jestRunCLI", seconds = t_jestRunCLI - t_jestRunCLI0 },
				{ name = Protocol.runner.totalPhase, seconds = os.clock() - t0 },
			}),
		}))
	end, {
		abandonNote = function()
			return RunnerResult.noteAbandon(lastSeen)
		end,
		onAbandon = function()
			if pending ~= nil then
				pending:cancel()
			end
		end,
		timeoutMs = budgetMs,
	})
	const timedOut = abandonCode == Protocol.errorCodes.Timeout
	RunnerResult.finishScheduling(stopScheduling)

	if restoreCapture then
		restoreCapture()
	end

	SetupTiming.unpatch(setupTimingState)
	SnapshotPatch.unpatch(patchState)

	const jestOutput = if ok
		then value
		else HttpService:JSONEncode(RunnerResult.fail(PromiseError.normalize(value), {
			abandon = if timedOut then Protocol.abandons.Timeout else nil,
			captureInstalled = progress.captureInstalled,
			code = abandonCode or RunnerError.codeOf(value),
			phase = progress.phase,
		}))

	return {
		bannerOutput = encodeBanner(capturedMessages),
		jestOutput = jestOutput,
		timedOut = timedOut,
	}
end

function module.runEntry(
	callingScript: LuaSourceContainer,
	config: Config,
	hooks: EntryHooks
): EntryOutcome
	const t0 = os.clock()
	const progress: Progress = { phase = Protocol.phases.Staging }
	const stopCapture = if hooks.capture then GameOutputCapture.start() else nil

	local ok: boolean, value: any = true, nil
	if hooks.stage then
		ok, value = pcall(hooks.stage)
	end

	if ok then
		ok, value = pcall(module.run, callingScript, config, progress)
	end

	const elapsedMs = math.floor((os.clock() - t0) * 1000)

	local cleanUpOk: boolean, cleanUpErr: any = true, nil
	if hooks.cleanUp then
		cleanUpOk, cleanUpErr = pcall(hooks.cleanUp, if ok then value else nil)
	end

	const gameOutput = if stopCapture then stopCapture() else nil
	if not cleanUpOk then
		warn(`Runner clean-up hook threw: {tostring(cleanUpErr)}`)
	end

	if ok then
		const outcome = value :: Outcome
		return {
			bannerOutput = outcome.bannerOutput,
			elapsedMs = elapsedMs,
			gameOutput = gameOutput,
			jestOutput = outcome.jestOutput,
			timedOut = outcome.timedOut,
		}
	end

	return {
		elapsedMs = elapsedMs,
		gameOutput = gameOutput,
		jestOutput = HttpService:JSONEncode(RunnerResult.fail(PromiseError.normalize(value), {
			captureInstalled = progress.captureInstalled,
			phase = progress.phase,
		})),
		timedOut = false,
	}
end

return module
