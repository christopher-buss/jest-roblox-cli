--!strict
const HttpService = game:GetService("HttpService")
const ReplicatedStorage = game:GetService("ReplicatedStorage")
const RunService = game:GetService("RunService")
const ServerStorage = game:GetService("ServerStorage")
const StudioTestService = game:GetService("StudioTestService")

const Envelope = require(script.Parent.shared.envelope)
const Protocol = require(script.Parent.shared.protocol)
const FRAME = Protocol.studio.frame
const PROTOCOL_VERSION = Protocol.studio.protocolVersion
const RUNNING_WAIT_SECONDS = Protocol.studio.runningWaitSeconds
const SIDE_CHANNEL_ATTRIBUTE = Protocol.studio.sideChannelAttribute

const RUNNING_POLL_SECONDS = 0.05

const function waitUntilRunning(): boolean
	const deadline = os.clock() + RUNNING_WAIT_SECONDS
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
		if typeof(ServerStorage:GetAttribute(SIDE_CHANNEL_ATTRIBUTE)) == "string" then
			warn(
				`[jest-roblox] the play server did not start running within {RUNNING_WAIT_SECONDS}s; this copy of the run-mode plugin stands down`
			)
		end

		return
	end
end

local versionOk, PluginVersion = pcall(
	require,
	script.Parent:FindFirstChild(Protocol.studio.pluginVersionModule) :: ModuleScript
)
if not versionOk or typeof(PluginVersion) ~= "string" then
	PluginVersion = "unknown"
end

local keyOk, PluginKey =
	pcall(require, script.Parent:FindFirstChild(Protocol.studio.pluginKeyModule) :: ModuleScript)
if not keyOk or typeof(PluginKey) ~= "string" then
	PluginKey = nil
end

const RUN_CLAIM_ATTRIBUTE = Protocol.studio.runClaimAttribute

const MISMATCH_DEFER_SECONDS = 3
const CLAIM_POLL_SECONDS = 0.05

const HOST_READY_TIMEOUT_SECONDS = 10

const HOST_READY_ATTRIBUTE = Protocol.studio.vmHostReadyAttribute

const NIL_RELAY_WAIT_SECONDS = Protocol.studio.nilRelayWaitSeconds
const ARGS_WAIT_SECONDS = 5

type SideChannel = { payload: { [string]: unknown }?, requestId: unknown, url: unknown }

local sideChannel: SideChannel? = nil
const rawSideChannel = ServerStorage:GetAttribute(SIDE_CHANNEL_ATTRIBUTE)
if typeof(rawSideChannel) == "string" then
	const decodeOk, decoded = pcall(HttpService.JSONDecode, HttpService, rawSideChannel)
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

local hostSocket: WebStreamClient? = nil
local hasNilRelay = false
if sideChannel ~= nil then
	const channel = sideChannel
	const connectOk, socket = pcall(function()
		return HttpService:CreateWebStreamClient(
			Enum.WebStreamClientType.WebSocket,
			{ Url = channel.url }
		)
	end)
	if connectOk then
		hostSocket = socket
		socket.Opened:Once(function()
			socket:Send(HttpService:JSONEncode({
				type = FRAME.pluginReady,
				requestId = channel.requestId,
			}))
		end)
		socket.MessageReceived:Connect(function(data: string)
			const frameOk, frame = pcall(HttpService.JSONDecode, HttpService, data)
			if
				frameOk
				and typeof(frame) == "table"
				and frame.type == FRAME.nilRelay
				and frame.requestId == channel.requestId
			then
				hasNilRelay = true
			end
		end)
	else
		warn(`[jest-roblox] failed to open the studio-cli socket: {tostring(socket)}`)
	end
end

local usesSideChannel = false

-- The CLI rejects a reply with no protocolVersion echo as a stale plugin.
const function endTest(jestOutput: string, gameOutput: string?): ()
	const result = {
		jestOutput = jestOutput,
		gameOutput = gameOutput or "[]",
		protocolVersion = PROTOCOL_VERSION,
		pluginKey = PluginKey,
		pluginVersion = PluginVersion,
	}
	const ok, endErr = pcall(function()
		if usesSideChannel then
			result.type = FRAME.results
			const socket = hostSocket :: WebStreamClient
			result.requestId = (sideChannel :: SideChannel).requestId
			socket:Send(HttpService:JSONEncode(result))
		else
			StudioTestService:EndTest(result)
		end
	end)
	if not ok then
		warn(`[jest-roblox] EndTest failed: {tostring(endErr)}`)
	end
end

const function endWithError(err: string): ()
	endTest(HttpService:JSONEncode(Envelope.failure(err)), "[]")
end

local testArgs = StudioTestService:GetTestArgs()
const argsDeadline = os.clock()
	+ if hostSocket ~= nil then NIL_RELAY_WAIT_SECONDS else ARGS_WAIT_SECONDS
while testArgs == nil and not hasNilRelay and os.clock() < argsDeadline do
	task.wait(0.1)
	testArgs = StudioTestService:GetTestArgs()
end

-- Remove this fallback once Roblox fixes
-- https://devforum.roblox.com/t/executerunmodeasync-returns-nil-when-called-from-task-runscript-before-the-place-reaches-placeidle/4921336
if testArgs == nil and hasNilRelay then
	testArgs = (sideChannel :: SideChannel).payload
	usesSideChannel = true
end

if typeof(testArgs) ~= "table" or testArgs.test ~= true then
	return
end

if testArgs.pluginKey == plugin.Name then
	testArgs.pluginKey = PluginKey
end

const clientVersion = if typeof(testArgs.protocolVersion) == "number"
	then testArgs.protocolVersion
	else nil
const requestedKey = if typeof(testArgs.pluginKey) == "string" then testArgs.pluginKey else nil
const thisCopy = PluginKey or `manually installed {PluginVersion}`
local mismatchMessage: string? = nil
if clientVersion ~= PROTOCOL_VERSION then
	mismatchMessage =
		`Studio plugin protocol version mismatch: plugin v{PROTOCOL_VERSION} ({PluginVersion}), CLI v{clientVersion}. Update the jest-roblox Studio plugin to match the CLI.`
elseif requestedKey ~= nil and requestedKey ~= PluginKey then
	mismatchMessage =
		`{Protocol.studio.pluginKeyMismatch}: the CLI asked for plugin {requestedKey}, but no copy with that key answered (this copy: {thisCopy}). The CLI's managed plugin did not load.`
end

if mismatchMessage ~= nil then
	-- `EndTest` is first-past-the-post: defer to a copy that can serve the run
	-- before reporting, or a stale copy's refusal wins.
	const started = os.clock()
	while
		ServerStorage:GetAttribute(RUN_CLAIM_ATTRIBUTE) == nil
		and ReplicatedStorage:GetAttribute(RUN_CLAIM_ATTRIBUTE) == nil
	do
		const waited = os.clock() - started
		if waited >= MISMATCH_DEFER_SECONDS then
			const seconds = string.format("%.1f", waited)
			print(
				`[jest-roblox] plugin {thisCopy} reports a mismatch after {seconds}s with no run claim`
			)
			endWithError(mismatchMessage)
			return
		end

		task.wait(CLAIM_POLL_SECONDS)
	end

	print(`[jest-roblox] plugin {thisCopy} stands down: another copy claimed the run`)
	return
end

print(`[jest-roblox] plugin {thisCopy} claims the run`)

-- Claim the run before doing anything that takes time, so the copies that
-- cannot serve it stand down rather than answering in our place.
ServerStorage:SetAttribute(RUN_CLAIM_ATTRIBUTE, PROTOCOL_VERSION)
ReplicatedStorage:SetAttribute(RUN_CLAIM_ATTRIBUTE, PROTOCOL_VERSION)
ServerStorage:SetAttribute(SIDE_CHANNEL_ATTRIBUTE, nil)

const readyChannel = testArgs.readyChannel
if typeof(readyChannel) == "table" then
	const readyOk, readySocket = pcall(function()
		return HttpService:CreateWebStreamClient(
			Enum.WebStreamClientType.WebSocket,
			{ Url = readyChannel.url }
		)
	end)
	if readyOk then
		readySocket.Opened:Once(function()
			readySocket:Send(HttpService:JSONEncode({
				type = FRAME.pluginReady,
				requestId = readyChannel.requestId,
			}))
		end)
	end
end

const loadStringEnabled = pcall(function()
	loadstring("return true")
end)

if not loadStringEnabled then
	endWithError("LoadString must be enabled in ServerScriptService to run tests")
	return
end

for _ = 1, 2 do
	task.wait(CLAIM_POLL_SECONDS)
end

const VmParallel = require(script.Parent.shared["vm-parallel"])

const function encode(value: unknown): string
	return HttpService:JSONEncode(value)
end

-- Level-triggered: readiness is an attribute, so a host that bound before this
-- runs is still seen. Sorted by name so slice 1 always lands on host1.
const function collectReadyHosts(limit: number): { Actor }
	const folder = script.Parent:FindFirstChild("vmHosts")
	if folder == nil then
		return {}
	end

	const ready: { Actor } = {}
	const deadline = os.clock() + HOST_READY_TIMEOUT_SECONDS
	repeat
		table.clear(ready)
		const children = folder:GetChildren()
		table.sort(children, function(left: Instance, right: Instance): boolean
			return left.Name < right.Name
		end)

		for _, child in children do
			const hostScript = child:FindFirstChild("runner")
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

type StagedEntry = { config: { runnerJobIndex: number? }, pkg: string, project: string }

type HostExchange<Answer, Args...> = {
	expected: number,
	hosts: { Actor },
	message: string,
	payloadFor: (slice: { number }) -> unknown,
	readAnswer: (Args...) -> (number?, Answer),
	slices: { { number } },
	waitSeconds: number,
}

-- The main thread waits: `StudioTestService:EndTest` fails when called from
-- inside the BindableEvent handler.
const function exchangeWithHosts<Answer, Args...>(exchange: HostExchange<Answer, Args...>): { [number]: Answer }
	const results = script.Parent.vmHosts.results :: BindableEvent
	const received: { [number]: Answer } = {}
	local receivedCount = 0
	const connection = results.Event:Connect(function(...)
		const index, answer = exchange.readAnswer(...)
		if index ~= nil and received[index] == nil then
			received[index] = answer
			receivedCount += 1
		end
	end)

	for hostIndex, slice in exchange.slices do
		exchange.hosts[hostIndex]:SendMessage(exchange.message, exchange.payloadFor(slice))
	end

	const deadline = os.clock() + exchange.waitSeconds
	while receivedCount < exchange.expected and os.clock() < deadline do
		task.wait(0.05)
	end

	connection:Disconnect()
	return received
end

const function missingError(waitSeconds: number): string
	const seconds = string.format("%.0f", waitSeconds)
	return `The VM host running this project stopped answering (timed out after {seconds}s)`
end

-- A host past the deadline is still running, so it takes no further package,
-- and answers carry their batch number so a late one cannot fill this batch.
const function fanOutToHosts(hosts: { Actor }, runBudgetMs: number?)
	const waitSeconds = VmParallel.resolveHostDeadlineSeconds(runBudgetMs)
	const live = table.clone(hosts)
	local batch = 0

	const function failAll(entries: { StagedEntry }, message: string): { Envelope.Entry }
		const failed: { Envelope.Entry } = {}
		for index, entry in entries do
			failed[index] =
				VmParallel.workspaceErrorEntry(entry, { encode = encode, message = message })
		end

		return failed
	end

	return function(entries: { StagedEntry }): { Envelope.Entry }
		if #live == 0 then
			return failAll(
				entries,
				"No VM host is left to run this project: every host stopped answering"
			)
		end

		batch += 1
		const current = batch
		const slices = VmParallel.planSlices({ configCount = #entries, hostCount = #live })
		const received = exchangeWithHosts({
			expected = #entries,
			hosts = live,
			message = "runStaged",
			payloadFor = function(slice)
				const sliceEntries = {}
				for _, index in slice do
					table.insert(sliceEntries, entries[index])
				end

				return { batch = current, entries = sliceEntries, indices = slice }
			end,
			readAnswer = function(index: number, result: Envelope.Entry, answerBatch: number)
				return if answerBatch == current then index else nil, result
			end,
			slices = slices,
			waitSeconds = waitSeconds,
		})

		const ordered = failAll(entries, missingError(waitSeconds))
		const stuck: { [Actor]: true } = {}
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
	const embeddedOk, EmbeddedRunner =
		pcall(require, script.Parent.shared.staging["embedded-runner"])
	if not embeddedOk then
		endWithError(`Failed to require shared.staging.embedded-runner: {tostring(EmbeddedRunner)}`)
		return
	end

	local fanOut = nil
	const vmParallel = testArgs.workspace.vmParallel
	const hostLimit = if typeof(vmParallel) == "number"
		then math.min(vmParallel, EmbeddedRunner.largestPackageSize(testArgs.workspace.entries))
		else 0
	if hostLimit > 1 then
		const hosts = collectReadyHosts(hostLimit)
		if #hosts > 0 then
			fanOut = fanOutToHosts(hosts, testArgs.workspace.runBudgetMs)
		else
			warn("[jest-roblox] no parallel VM hosts became ready; running projects sequentially")
		end
	end

	const runOk, entriesOrErr, outcome =
		pcall(EmbeddedRunner.runEmbedded, script, testArgs.workspace, { fanOut = fanOut })
	if not runOk then
		endWithError(`EmbeddedRunner.runEmbedded threw: {tostring(entriesOrErr)}`)
		return
	end

	endTest(HttpService:JSONEncode(Envelope.task(entriesOrErr, outcome)), "[]")
	return
end

if testArgs.configs == nil then
	const keysOk, keys = pcall(HttpService.JSONEncode, HttpService, testArgs)
	endWithError(`testArgs.configs is nil. Keys: {(if keysOk then keys else "<unencodable>")}`)
	return
end

const configs = {}
const runtimeStubMounts: { { string } } = {}
for index, entry in testArgs.configs do
	configs[index] = entry.config
	runtimeStubMounts[index] = entry.runtimeStubMounts or {}
end

const requireOk, Runner = pcall(require, script.Parent.shared.runner)
if not requireOk then
	endWithError(`Failed to require shared.runner: {tostring(Runner)}`)
	return
end

const stubHooksOk, StubHooks = pcall(require, script.Parent.shared["runtime-stub-hooks"])
if not stubHooksOk then
	endWithError(`Failed to require shared.runtime-stub-hooks: {tostring(StubHooks)}`)
	return
end

const GameOutputCapture = require(script.Parent.shared["game-output-capture"])

const function runInVmHosts(requested: number): ({ VmParallel.ProjectEntry }?, string?)
	const hosts = collectReadyHosts(math.min(requested, #configs))
	if #hosts == 0 then
		warn("[jest-roblox] no parallel VM hosts became ready; running projects sequentially")
		return nil, nil
	end

	const stopCapture = GameOutputCapture.start()

	const slices = VmParallel.planSlices({
		configCount = #configs,
		hostCount = math.min(requested, #hosts),
		mounts = runtimeStubMounts,
	})

	const waitSeconds = VmParallel.resolveHostDeadlineSeconds(testArgs.runBudgetMs)
	const received = exchangeWithHosts({
		expected = #configs,
		hosts = hosts,
		message = "run",
		payloadFor = function(slice)
			const payload = { configs = {}, indices = slice, runtimeStubMounts = {} }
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

	const entries = VmParallel.finalizeEntries({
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

const vmParallel = if typeof(testArgs.vmParallel) == "number" then testArgs.vmParallel else 0
if vmParallel > 1 and #configs > 1 then
	const entries, gameOutput = runInVmHosts(vmParallel)
	if entries ~= nil then
		endTest(
			HttpService:JSONEncode(Envelope.task(entries, { batch = true })),
			gameOutput or "[]"
		)
		return
	end
end

const hooks, cleanupAllStubs = StubHooks.create(runtimeStubMounts)

const runOk, entriesOrErr = pcall(Runner.runProjects, script, configs, hooks)
-- Also clears `_G` when every afterConfig hook already ran, in case one yielded early.
cleanupAllStubs()
if not runOk then
	endWithError(`Runner.runProjects threw: {tostring(entriesOrErr)}`)
	return
end

endTest(HttpService:JSONEncode(Envelope.task(entriesOrErr)), "[]")
