--!nocheck
local request = __REQUEST__
local sideChannelPayload = __SIDE_CHANNEL_PAYLOAD__
local runState = __RUN_STATE__
local runClaim = __RUN_CLAIM__
local replicatedStorageRunClaim = __REPLICATED_STORAGE_RUN_CLAIM__
local results = {}
local relayedResults = {}
local readyReports = {}
local failsSocket = __FAILS_SOCKET__
local encoded = {}
local elapsed = 0
local serverStorageAttributes = {}
local replicatedStorageAttributeAccess = {}
local receiveRelay = nil
local socketsOpened = 0
local testArgsReads = 0
local Studio
local logs = {}
local waiting = {}
local waitCount = 0

local HttpService = {}
function HttpService:JSONEncode(value)
	local token = "json#" .. tostring(#encoded + 1)
	table.insert(encoded, value)
	encoded[token] = value
	return token
end

function HttpService:JSONDecode(token)
	return encoded[token]
end

function HttpService:CreateWebStreamClient(_kind, options)
	assert(not failsSocket, "WebStreamClient cap reached")
	socketsOpened += 1
	return {
		Opened = { Once = function(_self, callback) callback() end },
		MessageReceived = { Connect = function(_self, callback) receiveRelay = callback end },
		Send = function(_self, token)
			local frame = HttpService:JSONDecode(token)
			if frame.type == Studio.frame.results then
				table.insert(relayedResults, frame)
			elseif frame.type == Studio.frame.pluginReady then
				table.insert(readyReports, { requestId = frame.requestId, url = options.Url })
			end
		end,
	}
end

local replicatedStorageAttributes = {}
local ReplicatedStorage = {}
function ReplicatedStorage:GetAttribute(name)
	if name ~= Studio.runClaimAttribute then
		table.insert(replicatedStorageAttributeAccess, name)
	end
	return replicatedStorageAttributes[name]
end

function ReplicatedStorage:SetAttribute(name, value)
	if name ~= Studio.runClaimAttribute then
		table.insert(replicatedStorageAttributeAccess, name)
	end
	replicatedStorageAttributes[name] = value
end

local ServerStorage = {}
function ServerStorage:GetAttribute(name)
	return serverStorageAttributes[name]
end

function ServerStorage:SetAttribute(name, value)
	serverStorageAttributes[name] = value
end

local StudioTestService = {}
function StudioTestService:GetTestArgs()
	testArgsReads += 1
	return request
end

function StudioTestService:EndTest(result)
	assert(#results == 0, "EndTest: can only be called once")
	table.insert(results, result)
end

local services = {
	HttpService = HttpService,
	ReplicatedStorage = ReplicatedStorage,
	RunService = {
		IsEdit = function() return runState.edit == true end,
		IsRunning = function() return elapsed >= (runState.runningAfter or 0) end,
	},
	StudioTestService = StudioTestService,
	MemoryStoreService = {},
	LogService = {},
	Lighting = {},
	ServerStorage = ServerStorage,
	StarterPlayer = {},
}
local game = {}
function game:GetService(name)
	assert(services[name], "Unexpected service: " .. name)
	return services[name]
end

local os = { clock = function() return elapsed end }
local task = {
	wait = function(seconds)
		waitCount += 1
		table.insert(waiting, { order = waitCount, thread = coroutine.running(), wake = elapsed + seconds })
		coroutine.yield()
		return seconds
	end,
}
local loadstring = function(source)
	assert(source == "return true", "Unexpected LoadString request")
	return function() return true end
end
local plugin = { Name = "user_JestRobloxRunner.rbxm" }
local Enum = {
	WebStreamClientType = { WebSocket = "WebSocket" },
	MessageType = { MessageOutput = { Value = 0 }, MessageWarning = { Value = 2 } },
}
local function scriptOf(pluginKey)
	return {
		Parent = {
			FindFirstChild = function(_self, name)
				return if name == Studio.pluginKeyModule then pluginKey else nil
			end,
			shared = { envelope = "envelope", protocol = "protocol", ["vm-parallel"] = "vm-parallel", staging = { ["embedded-runner"] = "staging/embedded-runner" } },
		},
	}
end
local factories = {}
local loaded = {}
local loadModule
loadModule = function(module)
	if module == "staging/embedded-runner" then
		elapsed += runState.workSeconds
	end
	assert(factories[module], "ModuleScript is absent: " .. tostring(module))
	if loaded[module] == nil then
		loaded[module] = factories[module]()
	end
	return loaded[module]
end
local require = loadModule
local warnings = {}
local warn = function(message) table.insert(warnings, message) end

__MODULES__

Studio = loadModule("protocol").studio
if sideChannelPayload ~= nil then
	serverStorageAttributes[Studio.sideChannelAttribute] = HttpService:JSONEncode({
		url = "ws://127.0.0.1:12345",
		requestId = "request-123",
		payload = sideChannelPayload,
	})
end
serverStorageAttributes[Studio.runClaimAttribute] = runClaim
replicatedStorageAttributes[Studio.runClaimAttribute] = replicatedStorageRunClaim

local function runPlugin(script, print)
__PLUGIN__
end

local function runCopyBeforeTheFix(pluginKey)
	if pluginKey == request.pluginKey then
		ServerStorage:SetAttribute(Studio.runClaimAttribute, Studio.protocolVersion)
		ReplicatedStorage:SetAttribute(Studio.runClaimAttribute, Studio.protocolVersion)
		elapsed += runState.workSeconds
		task.wait(0.05)
		StudioTestService:EndTest({
			jestOutput = HttpService:JSONEncode({ entries = {}, success = true }),
			pluginKey = pluginKey,
		})
		return
	end

	local deadline = os.clock() + 3
	repeat
		if
			ServerStorage:GetAttribute(Studio.runClaimAttribute) ~= nil
			or ReplicatedStorage:GetAttribute(Studio.runClaimAttribute) ~= nil
		then
			return
		end

		task.wait(0.05)
	until os.clock() >= deadline

	StudioTestService:EndTest({
		jestOutput = HttpService:JSONEncode({ err = Studio.pluginKeyMismatch, success = false }),
		pluginKey = pluginKey,
	})
end

local function resume(thread, ...)
	local ok, err = coroutine.resume(thread, ...)
	assert(ok, err)
end

for _, copy in runState.copies do
	if copy.key ~= nil then
		factories[copy.key] = function() return copy.key end
	end

	if copy.beforeTheFix then
		resume(coroutine.create(runCopyBeforeTheFix), copy.key)
	else
		resume(coroutine.create(runPlugin), scriptOf(copy.key), function(message)
			table.insert(logs, message)
		end)
	end
end

while #waiting > 0 do
	local nextIndex = 1
	for index, waiter in waiting do
		local best = waiting[nextIndex]
		if waiter.wake < best.wake or (waiter.wake == best.wake and runState.resumesLastWaiterFirst and waiter.order > best.order) then
			nextIndex = index
		end
	end

	local waiter = table.remove(waiting, nextIndex)
	elapsed = math.max(elapsed, waiter.wake)
	if receiveRelay ~= nil then
		receiveRelay(HttpService:JSONEncode({ type = Studio.frame.nilRelay, requestId = "request-123" }))
		receiveRelay = nil
	end

	resume(waiter.thread)
end

__ASSERTION__
assert(#replicatedStorageAttributeAccess == 0, "The plugin used ReplicatedStorage attribute " .. tostring(replicatedStorageAttributeAccess[1]))
assert(#warnings == 0, "Unexpected warning: " .. tostring(warnings[1]))
print("ALL OK")
