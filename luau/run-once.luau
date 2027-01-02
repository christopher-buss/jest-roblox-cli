--!strict
const HttpService = game:GetService("HttpService")

const BodyTimeout = require("./body-timeout")
const GameOutputCapture = require("./game-output-capture")
const HookPolicy = require("./hook-policy")
const InfiniteYield = require("./infinite-yield")
const InstanceResolver = require("./instance-resolver")
const InterceptWriteable = require("./intercept-writeable")
const JestPackages = require("./jest-packages")
const LastSeen = require("./last-seen")
const PackageRuntime = require("./package-runtime")
const PhaseTiming = require("./phase-timing")
const ProcessCapture = require("./process-capture")
const PromiseError = require("./promise-error")
const Protocol = require("./protocol")

const RengineProtocol = require("./r-engine-protocol")

const RengineTestProgress = require("./r-engine-test-progress")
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
	runnerBodyTimeoutMs: number?,
	runnerCaptureGameOutput: boolean?,
	runnerCoverage: boolean?,
	runnerJobIndex: number?,
	runnerPerTestCoverage: boolean?,
	runnerTimeoutMs: number?,
	runnerTiming: boolean?,
	[string]: unknown,
}

type JestRun = {
	cancel: (self: JestRun) -> (),
	expect: (self: JestRun) -> { results: { testResults: { { testFilePath: string } } } },
}

type JestConfig = {
	setupFiles: { Instance }?,
	setupFilesAfterEnv: { Instance }?,
	[string]: unknown,
}

type Jest = {
	runCLI: (
		callingScript: LuaSourceContainer,
		config: JestConfig,
		projects: { Instance }?
	) -> JestRun,
}

export type Progress = {
	captureInstalled: boolean?,
	hostElapsedSeconds: (() -> number)?,
	phase: string,

	testProgress: string?,
}

export type Outcome = {
	bannerOutput: string?,
	jestOutput: string,
	timedOut: boolean,
}

export type EntryHooks = {
	capture: boolean,
	cleanUp: ((outcome: Outcome?) -> ())?,
	hostElapsedSeconds: (() -> number)?,
	stage: (() -> ())?,
}

export type EntryOutcome = {
	bannerOutput: string?,
	elapsedMs: number,
	gameOutput: string?,
	jestOutput: string,
	timedOut: boolean,
}

const module = {
	errorCodes = Protocol.errorCodes,
}

const function resolvePaths(paths: { string }?): { Instance }?
	if paths == nil then
		return nil
	end

	if #paths == 0 then
		return {}
	end

	const resolved = {}
	for _, path in paths do
		table.insert(resolved, InstanceResolver.findInstance(path))
	end

	return resolved
end

const function encodeBanner(capturedMessages: { CapturedMessage }): string?
	if #capturedMessages == 0 then
		return nil
	end

	const ok, encoded = pcall(function()
		return HttpService:JSONEncode(capturedMessages)
	end)

	return if ok then encoded else nil
end

function module.run(callingScript: LuaSourceContainer, options: Config, progress: Progress): Outcome
	const config = table.clone(options)
	const t0 = os.clock()
	const timingEnabled = config.runnerTiming == true
	const budgetMs = config.runnerTimeoutMs
	const bodyTimeoutMs = config.runnerBodyTimeoutMs

	const testProgress = progress.testProgress
	const rEngineWithoutHostClock = testProgress ~= nil and progress.hostElapsedSeconds == nil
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

	config[RengineProtocol.ConfigKey] = nil

	-- Before `require(Jest)`, so Jest captures the mock; all later steps sit in
	-- the guard so the unpatches run, or the next run saves this mock as original.
	const snapshotWrites: { [string]: string } = {}
	const fileSnapshotWrites: { [string]: string }? = if testProgress then {} else nil
	const packages = JestPackages.resolve(jestModule)
	const hookCauses: HookPolicy.Causes = {}
	const t_patchSnapshot0 = os.clock()
	const patchState = HookPolicy.optional(hookCauses, function()
		return SnapshotPatch.patch(packages, {
			writes = snapshotWrites,

			fileWrites = fileSnapshotWrites,
		})
	end)
	const t_patchSnapshot = os.clock()

	const capturedMessages: { CapturedMessage } = {}
	const restoreCapture = HookPolicy.optional(hookCauses, function()
		return ProcessCapture.install(packages, capturedMessages)
	end)
	progress.captureInstalled = restoreCapture ~= nil

	local pending: JestRun? = nil
	local lastSeen: LastSeen.Watch? = nil

	const stops: { () -> string? } = {}

	const function armOptional(arm: () -> () -> string?)
		const stop = HookPolicy.optional(hookCauses, arm)
		if stop ~= nil then
			table.insert(stops, stop)
		end
	end

	const function stopHooks()
		-- Last armed, first stopped: hooks that wrap one function unwrap in reverse.
		for index = #stops, 1, -1 do
			const stop = stops[index]
			stops[index] = nil
			HookPolicy.addCause(hookCauses, stop())
		end

		HookPolicy.addCause(hookCauses, if lastSeen then lastSeen.failure else nil)
	end

	local setupTimingState: SetupTiming.PatchState? = nil
	local packageRuntimeState: PackageRuntime.PatchState? = nil

	const ok, value, abandonCode = InfiniteYield.guard(function()
		const t_requireJest0 = os.clock()
		const Jest = (require :: (unknown) -> unknown)(jestModule) :: Jest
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
		const jestConfig = (config :: unknown) :: JestConfig
		jestConfig.setupFiles = resolvePaths(config.setupFiles)
		jestConfig.setupFilesAfterEnv = resolvePaths(config.setupFilesAfterEnv)
		const t_resolveSetupFiles = os.clock()

		packageRuntimeState = HookPolicy.optional(hookCauses, function()
			return PackageRuntime.patch({
				globals = _G,
				packages = packages,
				setupFiles = jestConfig.setupFiles,
				setupFilesAfterEnv = jestConfig.setupFilesAfterEnv,
			})
		end)
		setupTimingState = HookPolicy.optional(hookCauses, function()
			return SetupTiming.patch(packages, jestConfig.setupFiles, jestConfig.setupFilesAfterEnv)
		end)

		progress.phase = Protocol.phases.Run
		armOptional(function()
			return RunnerResult.beginScheduling(packages)
		end)
		lastSeen = RunnerResult.beginLastSeen(packages)
		const coverage = RunnerResult.beginCoverage(packages, {
			coverage = runnerCoverage,
			perTest = runnerPerTestCoverage,
		})

		if bodyTimeoutMs ~= nil then
			armOptional(function()
				return BodyTimeout.arm(packages, {
					now = progress.hostElapsedSeconds or os.clock,
					timeoutMs = bodyTimeoutMs,
				})
			end)
		end

		if testProgress then
			armOptional(function()
				return RengineTestProgress.arm(packages, {
					fileSnapshotWrites = fileSnapshotWrites,
					hostElapsedSeconds = progress.hostElapsedSeconds,
					prefix = testProgress,
				})
			end)
		end


		const t_jestRunCLI0 = os.clock()
		const runOk, result = pcall(function()
			const run = Jest.runCLI(callingScript, jestConfig, projectInstances)
			pending = run
			return run:expect()
		end)
		const t_jestRunCLI = os.clock()

		stopHooks()

		if not runOk then
			error(result, 0)
		end


		return HttpService:JSONEncode(RunnerResult.build(result.results, {
			coverage = coverage,
			hookCauses = hookCauses,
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
		hostElapsedSeconds = progress.hostElapsedSeconds,
		onAbandon = function()
			if pending ~= nil then
				pending:cancel()
			end
		end,
		timeoutMs = if rEngineWithoutHostClock then nil else budgetMs,
	})
	const timedOut = abandonCode == Protocol.errorCodes.Timeout
	stopHooks()

	if restoreCapture then
		restoreCapture()
	end

	SetupTiming.unpatch(setupTimingState)
	PackageRuntime.unpatch(packageRuntimeState)
	SnapshotPatch.unpatch(patchState)

	const jestOutput = if ok
		then value :: string
		else HttpService:JSONEncode(RunnerResult.fail(PromiseError.normalize(value), {
			abandon = if timedOut then Protocol.abandons.Timeout else nil,
			captureInstalled = progress.captureInstalled,
			code = abandonCode or RunnerError.codeOf(value),
			hookCauses = hookCauses,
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
	const progress: Progress = {
		hostElapsedSeconds = hooks.hostElapsedSeconds,
		phase = Protocol.phases.Staging,
	}
	const testProgress = config[RengineProtocol.ConfigKey]
	const progressPrefix = if typeof(testProgress) == "string" then testProgress else nil
	progress.testProgress = progressPrefix
	const stopCapture = if hooks.capture then GameOutputCapture.start(progressPrefix) else nil

	local ok: boolean, value: unknown = true, nil
	if hooks.stage then
		ok, value = pcall(hooks.stage)
	end

	if ok then
		ok, value = pcall(module.run, callingScript, config, progress)
	end

	const elapsedMs = math.floor((os.clock() - t0) * 1000)

	local cleanUpOk: boolean, cleanUpErr: unknown = true, nil
	if hooks.cleanUp then
		cleanUpOk, cleanUpErr = pcall(hooks.cleanUp, if ok then value :: Outcome else nil)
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
