--!strict
-- Lives in the plugin tree: jest-runtime reads `ModuleScript.Source`, which needs
-- plugin identity ("lacking capability PluginOrOpenCloud").
const HttpService = game:GetService("HttpService")
const RunService = game:GetService("RunService")

-- Set once `BindToMessage` is live: a message sent before the bind is dropped.
const READY_ATTRIBUTE = require(script.Parent.shared.protocol).studio.vmHostReadyAttribute

const actor = script:GetActor()
if actor == nil or not RunService:IsRunning() then
	return
end

const results = script.Parent.Parent.results :: BindableEvent
const VmParallel = require(script.Parent.shared["vm-parallel"])

type Entry = { bannerOutput: string?, elapsedMs: number, jestOutput: string }
type SlicePayload = {
	configs: { { [string]: unknown } },
	indices: { number },
	runtimeStubMounts: { { string } }?,
}
type StagedEntry = { config: { runnerJobIndex: number? }, pkg: string, project: string }
type StagedPayload = { batch: unknown, entries: { StagedEntry }, indices: { number } }

const function encode(value: unknown): string
	return HttpService:JSONEncode(value)
end

const function report(configIndex: number, entry: Entry): ()
	results:Fire(configIndex, entry.jestOutput, entry.bannerOutput, entry.elapsedMs)
end

const function reportSliceFailure(indices: { number }, message: string): ()
	for _, configIndex in indices do
		report(configIndex, VmParallel.failureEntry({ encode = encode, message = message }))
	end
end

const function runSlice(payload: SlicePayload): ()
	const indices: { number } = payload.indices

	const requireOk, modules = pcall(function()
		return {
			Runner = require(script.Parent.shared.runner),
			StubHooks = require(script.Parent.shared["runtime-stub-hooks"]),
		}
	end)
	if not requireOk then
		reportSliceFailure(indices, `VM host failed to require the runner: {tostring(modules)}`)
		return
	end

	-- The coordinator owns the one batch capture: `LogService.MessageOut` has no
	-- source identity, so every host would capture the whole batch.
	for _, cfg in payload.configs do
		cfg.runnerCaptureGameOutput = false
	end

	-- Injected in this VM: the stub reads its config from `_G`, which is per VM.
	const hooks, cleanupAll =
		modules.StubHooks.create(payload.runtimeStubMounts or table.create(#indices, {}))
	const runOk, entriesOrError = pcall(modules.Runner.runProjects, script, payload.configs, hooks)
	cleanupAll()

	if not runOk then
		reportSliceFailure(indices, `VM host slice threw: {tostring(entriesOrError)}`)
		return
	end

	for sliceIndex, configIndex in indices do
		const entry = entriesOrError[sliceIndex]
		if entry == nil then
			report(
				configIndex,
				VmParallel.failureEntry({
					encode = encode,
					message = "VM host produced no entry for this project",
				})
			)
			continue
		end

		report(configIndex, entry)
	end
end

const function runStagedSlice(payload: StagedPayload): ()
	const requireOk, EmbeddedRunner =
		pcall(require, script.Parent.shared.staging["embedded-runner"])
	for position, configIndex in payload.indices do
		const entry = payload.entries[position]
		local message = `VM host failed to require the embedded runner: {EmbeddedRunner}`
		if requireOk then
			const runOk, result = pcall(EmbeddedRunner.runStagedEntry, script, entry)
			if runOk then
				results:Fire(configIndex, result, payload.batch)
				continue
			end

			message = `VM host entry threw: {tostring(result)}`
		end

		results:Fire(
			configIndex,
			VmParallel.workspaceErrorEntry(entry, { encode = encode, message = message }),
			payload.batch
		)
	end
end

actor:BindToMessage("runStaged", function(payload: StagedPayload): ()
	-- A BindToMessage callback may not yield, and the run does.
	task.spawn(runStagedSlice, payload)
end)

actor:BindToMessage("run", function(rawPayload: string): ()
	-- A BindToMessage callback may not yield, and the run does.
	task.spawn(function(): ()
		const decodeOk, payload = pcall(function(): SlicePayload
			return HttpService:JSONDecode(rawPayload)
		end)
		if not decodeOk then
			warn(`[jest-roblox] VM host could not decode its slice: {tostring(payload)}`)
			return
		end

		const sliceOk, err = pcall(runSlice, payload)
		if not sliceOk then
			reportSliceFailure(payload.indices, `VM host errored: {tostring(err)}`)
		end
	end)
end)

script:SetAttribute(READY_ATTRIBUTE, true)
