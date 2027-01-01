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
		elapsed += seconds
		if receiveRelay ~= nil then
			receiveRelay(HttpService:JSONEncode({ type = Studio.frame.nilRelay, requestId = "request-123" }))
			receiveRelay = nil
		end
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
local script = {
	Parent = {
		FindFirstChild = function() return nil end,
		shared = { envelope = "envelope", protocol = "protocol", ["vm-parallel"] = "vm-parallel", staging = { ["embedded-runner"] = "staging/embedded-runner" } },
	},
}
local factories = {}
local loaded = {}
local loadModule
loadModule = function(module)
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

local function runPlugin()
__PLUGIN__
end

runPlugin()
__ASSERTION__
assert(#replicatedStorageAttributeAccess == 0, "The plugin used ReplicatedStorage attribute " .. tostring(replicatedStorageAttributeAccess[1]))
assert(#warnings == 0, "Unexpected warning: " .. tostring(warnings[1]))
print("ALL OK")
