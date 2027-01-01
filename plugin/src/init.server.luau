--!strict
const HttpService = game:GetService("HttpService")
const ReplicatedStorage = game:GetService("ReplicatedStorage")
const RunService = game:GetService("RunService")
const StudioTestService = game:GetService("StudioTestService")

if not RunService:IsEdit() then
	return
end

const Shared = script:WaitForChild("shared")
const Envelope = require(Shared:WaitForChild("envelope") :: ModuleScript)
const Protocol = require(Shared:WaitForChild("protocol") :: ModuleScript)
const PROTOCOL_VERSION = Protocol.studio.protocolVersion
const FRAME = Protocol.studio.frame

const RECONNECT_DELAY = 0.1
const MAX_RECONNECT_DELAY = 5

const socketUrl = require(script:WaitForChild("socket-url") :: ModuleScript)

-- `script` is the plugin root here, so `version` is a child of it, not a
-- sibling as in the run-mode runner.
local versionOk, PluginVersion =
	pcall(require, script:FindFirstChild(Protocol.studio.pluginVersionModule) :: ModuleScript)
if not versionOk or typeof(PluginVersion) ~= "string" then
	PluginVersion = "unknown"
end

const ReconnectLoop = require(script:WaitForChild("reconnect-loop") :: ModuleScript)

local IsDebug = ReplicatedStorage:GetAttribute("JEST_ROBLOX_DEBUG") == true
ReplicatedStorage:GetAttributeChangedSignal("JEST_ROBLOX_DEBUG"):Connect(function(): ()
	IsDebug = ReplicatedStorage:GetAttribute("JEST_ROBLOX_DEBUG") == true
end)

const toolbar = plugin:CreateToolbar("Jest-Roblox")
const startButton =
	toolbar:CreateButton("Jest Roblox", "Connect to jest-roblox CLI", "rbxassetid://4458901886")
const stopButton =
	toolbar:CreateButton("Stop", "Disconnect from jest-roblox CLI", "rbxassetid://4458901886")
startButton.Enabled = false

local ws: WebStreamClient? = nil
const connections: { RBXScriptConnection } = {}

const function debugPrint(...: unknown): ()
	if IsDebug then
		print("[jest-roblox]", ...)
	end
end

const function debugWarn(...: unknown): ()
	if IsDebug then
		warn("[jest-roblox]", ...)
	end
end

const function clearConnections(): ()
	for _, connection in connections do
		connection:Disconnect()
	end

	table.clear(connections)
end

const function disconnect(): ()
	clearConnections()

	if ws then
		-- A failed close must not stop the reconnect.
		pcall(function(): ()
			assert(ws, "Luau")
			ws:Close()
		end)
		ws = nil
	end
end

const function connect(attempt: ReconnectLoop.Attempt): ()
	disconnect()

	const url = socketUrl(Protocol.studio, function(name: string): unknown
		return ReplicatedStorage:GetAttribute(name)
	end)
	debugPrint(`[jest-roblox] Connecting to {url}...`)

	const success, socket = pcall(function(): WebStreamClient
		return HttpService:CreateWebStreamClient(Enum.WebStreamClientType.WebSocket, { Url = url })
	end)

	if not success then
		debugWarn(`[jest-roblox] Failed to connect: {tostring(socket)}`)
		attempt.failed()
		return
	end

	ws = socket
	assert(ws, "Luau")

	table.insert(
		connections,
		ws.MessageReceived:Connect(function(rawMessage: string): ()
			assert(ws, "Luau")

			const ok, message = pcall(function(): { [string]: unknown }
				return HttpService:JSONDecode(rawMessage)
			end)
			if not ok then
				debugWarn("[jest-roblox] Failed to decode message:", rawMessage)
				return
			end

			if message.action == Protocol.studio.runTestsAction then
				const clientVersion = if typeof(message.protocolVersion) == "number"
					then message.protocolVersion
					else nil
				if clientVersion ~= PROTOCOL_VERSION then
					debugWarn(
						`[jest-roblox] Protocol version mismatch: CLI v{clientVersion}, plugin v{PROTOCOL_VERSION}`
					)
					ws:Send(HttpService:JSONEncode({
						type = FRAME.versionMismatch,
						actualVersion = PROTOCOL_VERSION,
						expectedVersion = clientVersion or 0,
						requestId = message.requestId,
					}))
					return
				end

				debugPrint("[jest-roblox] Running tests via StudioTestService...")

				const payload = table.clone(message)
				payload.action = nil
				payload.pluginKey = plugin.Name
				payload.requestId = nil
				payload.test = true
				payload.protocolVersion = PROTOCOL_VERSION
				payload.readyChannel = { requestId = message.requestId, url = url }

				const runOk, result = pcall(function(): { gameOutput: string?, jestOutput: string? }
					return StudioTestService:ExecuteRunModeAsync(payload)
				end)

				if not runOk then
					debugWarn(`[jest-roblox] ExecuteRunModeAsync failed: {tostring(result)}`)
					ws:Send(HttpService:JSONEncode({
						type = FRAME.results,
						protocolVersion = PROTOCOL_VERSION,
						requestId = message.requestId,
						jestOutput = HttpService:JSONEncode(Envelope.failure(tostring(result))),
						gameOutput = "[]",
					}))
					return
				end

				ws:Send(HttpService:JSONEncode({
					type = FRAME.results,
					-- The CLI rejects a reply with no protocolVersion echo as a stale plugin.
					protocolVersion = PROTOCOL_VERSION,
					requestId = message.requestId,
					jestOutput = result.jestOutput or HttpService:JSONEncode(
						Envelope.failure("No jestOutput in run-mode result")
					),
					gameOutput = result.gameOutput or "[]",
				}))

				debugPrint("[jest-roblox] Results sent")
			end
		end)
	)

	const opened = ws.Opened:Once(function(): ()
		debugPrint("[jest-roblox] Connected to CLI")
		attempt.opened()

		assert(ws, "Luau")
		ws:Send(HttpService:JSONEncode({
			type = FRAME.hello,
			protocolVersion = PROTOCOL_VERSION,
			pluginVersion = PluginVersion,
			pluginName = plugin.Name,
		}))
	end)
	table.insert(connections, opened)

	const err = ws.Error:Once(function(_statusCode: number, errorMessage: string): ()
		debugWarn(`[jest-roblox] Connection error: {errorMessage}`)
		disconnect()
		attempt.failed()
	end)
	table.insert(connections, err)

	const closed = ws.Closed:Once(function(): ()
		debugPrint("[jest-roblox] Disconnected")
		disconnect()
		attempt.failed()
	end)
	table.insert(connections, closed)
end

const reconnectLoop = ReconnectLoop.new({
	cancel = task.cancel,
	connect = connect,
	delay = task.delay,
	initialDelay = RECONNECT_DELAY,
	maxDelay = MAX_RECONNECT_DELAY,
})

startButton.Click:Connect(function(): ()
	startButton.Enabled = false
	stopButton.Enabled = true
	reconnectLoop:start()
end)

stopButton.Click:Connect(function(): ()
	stopButton.Enabled = false
	startButton.Enabled = true
	reconnectLoop:stop()
	disconnect()
end)

plugin.Unloading:Connect(function(): ()
	reconnectLoop:stop()
	disconnect()
end)

task.defer(function(): ()
	reconnectLoop:start()
end)
