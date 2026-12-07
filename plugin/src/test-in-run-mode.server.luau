--!strict
local HttpService = game:GetService("HttpService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")
local StudioTestService = game:GetService("StudioTestService")

local Envelope = require(script.Parent.shared.envelope)
local Protocol = require(script.Parent.shared.protocol)
local FRAME = Protocol.studio.frame
local PROTOCOL_VERSION = Protocol.studio.protocolVersion
local RUNNING_WAIT_SECONDS = Protocol.studio.runningWaitSeconds
local SIDE_CHANNEL_VALUE = Protocol.studio.sideChannelValue
local RUNNING_POLL_SECONDS = 0.05

local function readSideChannel(): string?
	local carrier = ReplicatedStorage:FindFirstChild(SIDE_CHANNEL_VALUE)
	if carrier ~= nil and carrier:IsA("StringValue") then
		return (carrier :: StringValue).Value
	end

	return nil
end

local function waitUntilRunning(): boolean
	local deadline = os.clock() + RUNNING_WAIT_SECONDS
	while not RunService:IsRunning() do
		if os.clock() >= deadline then
			return false
		end

		task.wait(RUNNING_POLL_SECONDS)
	end

	return true
end

if not RunService:IsRunning() then
	if RunService:IsEdit() then
		return
	end

	if not waitUntilRunning() then
		if readSideChannel() ~= nil then
			warn(
				"[jest-roblox] the play server did not start running within "
					.. tostring(RUNNING_WAIT_SECONDS)
					.. "s; this copy of the run-mode plugin stands down"
			)
		end
		return
	end
end

local versionOk, PluginVersion =
	pcall(require, script.Parent:FindFirstChild(Protocol.studio.pluginVersionModule) :: any)
if not versionOk or typeof(PluginVersion) ~= "string" then
	PluginVersion = "unknown"
end

local keyOk, PluginKey =
	pcall(require, script.Parent:FindFirstChild(Protocol.studio.pluginKeyModule) :: any)
if not keyOk or typeof(PluginKey) ~= "string" then
	PluginKey = nil
end

local RUN_CLAIM_ATTRIBUTE = "JestRobloxRunClaimed"

local MISMATCH_DEFER_SECONDS = 3

local HOST_READY_TIMEOUT_SECONDS = 10

local HOST_READY_ATTRIBUTE = Protocol.studio.vmHostReadyAttribute

local NIL_RELAY_WAIT_SECONDS = Protocol.studio.nilRelayWaitSeconds
local ARGS_WAIT_SECONDS = 5

local sideChannel: any = nil
local rawSideChannel = readSideChannel()
if typeof(rawSideChannel) == "string" then
	local decodeOk, decoded = pcall(HttpService.JSONDecode, HttpService, rawSideChannel)
	if decodeOk and typeof(decoded) == "table" then
		sideChannel = decoded
	end
end

-- Every installed copy shares Studio's WebStreamClient cap, so only the copy
-- the run asks for may open the socket.
if
	sideChannel ~= nil
	and typeof(sideChannel.payload) == "table"
	and typeof(sideChannel.payload.pluginKey) == "string"
	and sideChannel.payload.pluginKey ~= PluginKey
then
	sideChannel = nil
end

local hostSocket: any = nil
local hasNilRelay = false
if sideChannel ~= nil then
	local connectOk, socket = pcall(function()
		return HttpService:CreateWebStreamClient(
			Enum.WebStreamClientType.WebSocket,
			{ Url = sideChannel.url }
		)
	end)
	if connectOk then
		hostSocket = socket
		socket.Opened:Once(function()
			socket:Send(HttpService:JSONEncode({
				type = FRAME.pluginReady,
				requestId = sideChannel.requestId,
			}))
		end)
		socket.MessageReceived:Connect(function(data: string)
			local frameOk, frame = pcall(HttpService.JSONDecode, HttpService, data)
			if
				frameOk
				and typeof(frame) == "table"
				and frame.type == FRAME.nilRelay
				and frame.requestId == sideChannel.requestId
			then
				hasNilRelay = true
			end
		end)
	else
		warn("[jest-roblox] failed to open the studio-cli socket: " .. tostring(socket))
	end
end

local usesSideChannel = false

-- The CLI rejects a reply with no protocolVersion echo as a stale plugin.
local function endTest(jestOutput: string, gameOutput: string?): ()
	local result = {
		jestOutput = jestOutput,
		gameOutput = gameOutput or "[]",
		protocolVersion = PROTOCOL_VERSION,
		pluginKey = PluginKey,
		pluginVersion = PluginVersion,
	}
	local ok, endErr = pcall(function()
		if usesSideChannel then
			result.type = FRAME.results
			result.requestId = sideChannel.requestId
			hostSocket:Send(HttpService:JSONEncode(result))
		else
			StudioTestService:EndTest(result)
		end
	end)
	if not ok then
		warn("[jest-roblox] EndTest failed: " .. tostring(endErr))
	end
end

local function endWithError(err: string): ()
	endTest(HttpService:JSONEncode(Envelope.failure(err)), "[]")
end

local testArgs = StudioTestService:GetTestArgs()
local argsDeadline = os.clock()
	+ if hostSocket ~= nil then NIL_RELAY_WAIT_SECONDS else ARGS_WAIT_SECONDS
while testArgs == nil and not hasNilRelay and os.clock() < argsDeadline do
	task.wait(0.1)
	testArgs = StudioTestService:GetTestArgs()
end

-- Remove this fallback once Roblox fixes
-- https://devforum.roblox.com/t/executerunmodeasync-returns-nil-when-called-from-task-runscript-before-the-place-reaches-placeidle/4921336
if testArgs == nil and hasNilRelay then
	testArgs = sideChannel.payload
	usesSideChannel = true
end

if typeof(testArgs) ~= "table" or testArgs.test ~= true then
	return
end

local clientVersion = if typeof(testArgs.protocolVersion) == "number"
	then testArgs.protocolVersion
	else nil
local requestedKey = if typeof(testArgs.pluginKey) == "string" then testArgs.pluginKey else nil
local mismatchMessage: string? = nil
if clientVersion ~= PROTOCOL_VERSION then
	mismatchMessage = "Studio plugin protocol version mismatch: plugin v"
		.. tostring(PROTOCOL_VERSION)
		.. " ("
		.. PluginVersion
		.. "), CLI v"
		.. tostring(clientVersion)
		.. ". Update the jest-roblox Studio plugin to match the CLI."
elseif requestedKey ~= nil and requestedKey ~= PluginKey then
	mismatchMessage = "Studio plugin key mismatch: the CLI asked for plugin "
		.. requestedKey
		.. ", but no copy with that key answered (this copy: "
		.. (PluginKey or ("manually installed " .. PluginVersion))
		.. "). The CLI's managed plugin did not load."
end

if mismatchMessage ~= nil then
	-- `EndTest` is first-past-the-post: defer to a copy that can serve the run
	-- before reporting, or a stale copy's refusal wins.
	local deadline = os.clock() + MISMATCH_DEFER_SECONDS
	repeat
		if ReplicatedStorage:GetAttribute(RUN_CLAIM_ATTRIBUTE) ~= nil then
			return
		end

		task.wait(0.05)
	until os.clock() >= deadline

	endWithError(mismatchMessage)
	return
end

-- Claim the run before doing anything that takes time, so the copies that
-- cannot serve it stand down rather than answering in our place.
ReplicatedStorage:SetAttribute(RUN_CLAIM_ATTRIBUTE, PROTOCOL_VERSION)
local sideChannelCarrier = ReplicatedStorage:FindFirstChild(SIDE_CHANNEL_VALUE)
if sideChannelCarrier ~= nil then
	sideChannelCarrier:Destroy()
end

local loadStringEnabled = pcall(function()
	loadstring("return true")
end)

if not loadStringEnabled then
	endWithError("LoadString must be enabled in ServerScriptService to run tests")
	return
end

local VmParallel = require(script.Parent.shared["vm-parallel"])

local function encode(value: any): string
	return HttpService:JSONEncode(value)
end

-- Level-triggered: readiness is an attribute, so a host that bound before this
-- runs is still seen. Sorted by name so slice 1 always lands on host1.
local function collectReadyHosts(limit: number): { Actor }
	local folder = script.Parent:FindFirstChild("vmHosts")
	if folder == nil then
		return {}
	end

	local ready: { Actor } = {}
	local deadline = os.clock() + HOST_READY_TIMEOUT_SECONDS
	repeat
		table.clear(ready)
		local children = folder:GetChildren()
		table.sort(children, function(left: Instance, right: Instance): boolean
			return left.Name < right.Name
		end)

		for _, child in children do
			local hostScript = child:FindFirstChild("runner")
			if
				child:IsA("Actor")
				and hostScript ~= nil
				and hostScript:GetAttribute(HOST_READY_ATTRIBUTE) == true
			then
				table.insert(ready, child)
			end
		end

		if #ready >= limit then
			break
		end

		task.wait(0.05)
	until os.clock() >= deadline

	return ready
end

type HostExchange = {
	expected: number,
	hosts: { Actor },
	message: string,
	payloadFor: (slice: { number }) -> any,
	readAnswer: (...any) -> (number?, any),
	slices: { { number } },
	waitSeconds: number,
}

-- The main thread waits: `StudioTestService:EndTest` fails when called from
-- inside the BindableEvent handler.
local function exchangeWithHosts(exchange: HostExchange): { [number]: any }
	local results = script.Parent.vmHosts.results :: BindableEvent
	local received: { [number]: any } = {}
	local receivedCount = 0
	local connection = results.Event:Connect(function(...: any)
		local index, answer = exchange.readAnswer(...)
		if index ~= nil and received[index] == nil then
			received[index] = answer
			receivedCount += 1
		end
	end)

	for hostIndex, slice in exchange.slices do
		exchange.hosts[hostIndex]:SendMessage(exchange.message, exchange.payloadFor(slice))
	end

	local deadline = os.clock() + exchange.waitSeconds
	while receivedCount < exchange.expected and os.clock() < deadline do
		task.wait(0.05)
	end

	connection:Disconnect()
	return received
end

local function missingError(waitSeconds: number): string
	return "The VM host running this project stopped answering (timed out after "
		.. string.format("%.0f", waitSeconds)
		.. "s)"
end

-- A host past the deadline is still running, so it takes no further package,
-- and answers carry their batch number so a late one cannot fill this batch.
local function fanOutToHosts(hosts: { Actor }, runBudgetMs: number?)
	local waitSeconds = VmParallel.resolveHostDeadlineSeconds(runBudgetMs)
	local live = table.clone(hosts)
	local batch = 0

	local function failAll(entries: { any }, message: string): { any }
		local failed = {}
		for index, entry in entries do
			failed[index] =
				VmParallel.workspaceErrorEntry(entry, { encode = encode, message = message })
		end

		return failed
	end

	return function(entries: { any }): { any }
		if #live == 0 then
			return failAll(
				entries,
				"No VM host is left to run this project: every host stopped answering"
			)
		end

		batch += 1
		local current = batch
		local slices = VmParallel.planSlices({ configCount = #entries, hostCount = #live })
		local received = exchangeWithHosts({
			expected = #entries,
			hosts = live,
			message = "runStaged",
			payloadFor = function(slice)
				local sliceEntries = {}
				for _, index in slice do
					table.insert(sliceEntries, entries[index])
				end

				return { batch = current, entries = sliceEntries, indices = slice }
			end,
			readAnswer = function(index: number, result: any, answerBatch: number)
				return if answerBatch == current then index else nil, result
			end,
			slices = slices,
			waitSeconds = waitSeconds,
		})

		local ordered = failAll(entries, missingError(waitSeconds))
		local stuck: { [Actor]: true } = {}
		for hostIndex, slice in slices do
			for _, index in slice do
				if received[index] == nil then
					stuck[live[hostIndex]] = true
				else
					ordered[index] = received[index]
				end
			end
		end

		for index = #live, 1, -1 do
			if stuck[live[index]] then
				table.remove(live, index)
			end
		end

		return ordered
	end
end

if testArgs.workspace ~= nil then
	local embeddedOk, EmbeddedRunner =
		pcall(require, script.Parent.shared.staging["embedded-runner"])
	if not embeddedOk then
		endWithError(
			"Failed to require shared.staging.embedded-runner: " .. tostring(EmbeddedRunner)
		)
		return
	end

	local fanOut = nil
	local vmParallel = testArgs.workspace.vmParallel
	local hostLimit = if typeof(vmParallel) == "number"
		then math.min(vmParallel, EmbeddedRunner.largestPackageSize(testArgs.workspace.entries))
		else 0
	if hostLimit > 1 then
		local hosts = collectReadyHosts(hostLimit)
		if #hosts > 0 then
			fanOut = fanOutToHosts(hosts, testArgs.workspace.runBudgetMs)
		else
			warn("[jest-roblox] no parallel VM hosts became ready; running projects sequentially")
		end
	end

	local runOk, entriesOrErr, outcome =
		pcall(EmbeddedRunner.runEmbedded, script, testArgs.workspace, fanOut)
	if not runOk then
		endWithError("EmbeddedRunner.runEmbedded threw: " .. tostring(entriesOrErr))
		return
	end

	endTest(HttpService:JSONEncode(Envelope.task(entriesOrErr, outcome)), "[]")
	return
end

if testArgs.configs == nil then
	local keysOk, keys = pcall(HttpService.JSONEncode, HttpService, testArgs)
	endWithError("testArgs.configs is nil. Keys: " .. (if keysOk then keys else "<unencodable>"))
	return
end

local configs = {}
local runtimeStubMounts: { { string } } = {}
for index, entry in testArgs.configs do
	configs[index] = entry.config
	runtimeStubMounts[index] = entry.runtimeStubMounts or {}
end

local requireOk, Runner = pcall(require, script.Parent.shared.runner)
if not requireOk then
	endWithError("Failed to require shared.runner: " .. tostring(Runner))
	return
end

local stubHooksOk, StubHooks = pcall(require, script.Parent.shared["runtime-stub-hooks"])
if not stubHooksOk then
	endWithError("Failed to require shared.runtime-stub-hooks: " .. tostring(StubHooks))
	return
end

local GameOutputCapture = require(script.Parent.shared["game-output-capture"])

local function runInVmHosts(requested: number): ({ any }?, string?)
	local hosts = collectReadyHosts(math.min(requested, #configs))
	if #hosts == 0 then
		warn("[jest-roblox] no parallel VM hosts became ready; running projects sequentially")
		return nil, nil
	end

	local stopCapture = GameOutputCapture.start()

	local slices = VmParallel.planSlices({
		configCount = #configs,
		hostCount = math.min(requested, #hosts),
		mounts = runtimeStubMounts,
	})

	local waitSeconds = VmParallel.resolveHostDeadlineSeconds(testArgs.runBudgetMs)
	local received = exchangeWithHosts({
		expected = #configs,
		hosts = hosts,
		message = "run",
		payloadFor = function(slice)
			local payload = { configs = {}, indices = slice, runtimeStubMounts = {} }
			for _, configIndex in slice do
				table.insert(payload.configs, configs[configIndex])
				table.insert(payload.runtimeStubMounts, runtimeStubMounts[configIndex] or {})
			end

			return encode(payload)
		end,
		readAnswer = function(
			configIndex: number,
			jestOutput: string,
			bannerOutput: string,
			elapsedMs: number
		)
			return configIndex,
				{ bannerOutput = bannerOutput, elapsedMs = elapsedMs, jestOutput = jestOutput }
		end,
		slices = slices,
		waitSeconds = waitSeconds,
	})

	local entries = VmParallel.finalizeEntries({
		configCount = #configs,
		encode = encode,
		missingError = missingError(waitSeconds),
		received = received,
	})
	for index, entry in entries do
		entry.jobIndex = configs[index].runnerJobIndex
	end

	return entries, stopCapture()
end

local vmParallel = if typeof(testArgs.vmParallel) == "number" then testArgs.vmParallel else 0
if vmParallel > 1 and #configs > 1 then
	local entries, gameOutput = runInVmHosts(vmParallel)
	if entries ~= nil then
		endTest(
			HttpService:JSONEncode(Envelope.task(entries, { batch = true })),
			gameOutput or "[]"
		)
		return
	end
end

local hooks, cleanupAllStubs = StubHooks.create(runtimeStubMounts)

local runOk, entriesOrErr = pcall(Runner.runProjects, script, configs, hooks)
-- Also clears `_G` when every afterConfig hook already ran, in case one yielded early.
cleanupAllStubs()
if not runOk then
	endWithError("Runner.runProjects threw: " .. tostring(entriesOrErr))
	return
end

endTest(HttpService:JSONEncode(Envelope.task(entriesOrErr)), "[]")
