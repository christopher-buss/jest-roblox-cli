--!strict
-- Lives in the plugin tree: jest-runtime reads `ModuleScript.Source`, which needs
-- plugin identity ("lacking capability PluginOrOpenCloud").
local HttpService = game:GetService("HttpService")
local RunService = game:GetService("RunService")

-- Set once `BindToMessage` is live: a message sent before the bind is dropped.
local READY_ATTRIBUTE = require(script.Parent.shared.protocol).studio.vmHostReadyAttribute

local actor = script:GetActor()
if actor == nil or not RunService:IsRunning() then
	return
end

local results = script.Parent.Parent.results :: BindableEvent
local VmParallel = require(script.Parent.shared["vm-parallel"])

local function encode(value: any): string
	return HttpService:JSONEncode(value)
end

local function report(configIndex: number, entry: any): ()
	results:Fire(configIndex, entry.jestOutput, entry.bannerOutput, entry.elapsedMs)
end

local function reportSliceFailure(indices: { number }, message: string): ()
	for _, configIndex in indices do
		report(configIndex, VmParallel.failureEntry({ encode = encode, message = message }))
	end
end

local function runSlice(payload: any): ()
	local indices: { number } = payload.indices

	local requireOk, modules = pcall(function(): any
		return {
			Runner = require(script.Parent.shared.runner),
			StubHooks = require(script.Parent.shared["runtime-stub-hooks"]),
		}
	end)
	if not requireOk then
		reportSliceFailure(indices, "VM host failed to require the runner: " .. tostring(modules))
		return
	end

	-- The coordinator owns the one batch capture: `LogService.MessageOut` has no
	-- source identity, so every host would capture the whole batch.
	for _, cfg in payload.configs do
		cfg.runnerCaptureGameOutput = false
	end

	-- Injected in this VM: the stub reads its config from `_G`, which is per VM.
	local hooks, cleanupAll =
		modules.StubHooks.create(payload.runtimeStubMounts or table.create(#indices, {}))
	local runOk, entriesOrError = pcall(modules.Runner.runProjects, script, payload.configs, hooks)
	cleanupAll()

	if not runOk then
		reportSliceFailure(indices, "VM host slice threw: " .. tostring(entriesOrError))
		return
	end

	for sliceIndex, configIndex in indices do
		local entry = entriesOrError[sliceIndex]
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

local function runStagedSlice(payload: any): ()
	local requireOk, EmbeddedRunner =
		pcall(require, script.Parent.shared.staging["embedded-runner"])
	for position, configIndex in payload.indices do
		local entry = payload.entries[position]
		local message = "VM host failed to require the embedded runner: "
			.. tostring(EmbeddedRunner)
		if requireOk then
			local runOk, result = pcall(EmbeddedRunner.runStagedEntry, script, entry)
			if runOk then
				results:Fire(configIndex, result, payload.batch)
				continue
			end

			message = "VM host entry threw: " .. tostring(result)
		end

		results:Fire(
			configIndex,
			VmParallel.workspaceErrorEntry(entry, { encode = encode, message = message }),
			payload.batch
		)
	end
end

actor:BindToMessage("runStaged", function(payload: any): ()
	-- A BindToMessage callback may not yield, and the run does.
	task.spawn(runStagedSlice, payload)
end)

actor:BindToMessage("run", function(rawPayload: string): ()
	-- A BindToMessage callback may not yield, and the run does.
	task.spawn(function(): ()
		local decodeOk, payload = pcall(function(): any
			return HttpService:JSONDecode(rawPayload)
		end)
		if not decodeOk then
			warn("[jest-roblox] VM host could not decode its slice: " .. tostring(payload))
			return
		end

		local sliceOk, err = pcall(runSlice, payload)
		if not sliceOk then
			reportSliceFailure(payload.indices, "VM host errored: " .. tostring(err))
		end
	end)
end)

script:SetAttribute(READY_ATTRIBUTE, true)
