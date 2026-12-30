--!nonstrict
-- The spec fills the placeholder globals before the script runs.
const runModePayloads = {}
local receive = nil
local opened = nil

const HttpService = {}
function HttpService:JSONEncode(value)
	return value
end

function HttpService:JSONDecode(value)
	return value
end

function HttpService:CreateWebStreamClient()
	const signal = {
		Once = function()
			return { Disconnect = function() end }
		end,
	}
	return {
		Closed = signal,
		Error = signal,
		MessageReceived = {
			Connect = function(_self, callback)
				receive = callback
				return { Disconnect = function() end }
			end,
		},
		Opened = {
			Once = function(_self, callback)
				opened = callback
				return { Disconnect = function() end }
			end,
		},
		Close = function() end,
		Send = function() end,
	}
end

const StudioTestService = {}
function StudioTestService:ExecuteRunModeAsync(payload)
	table.insert(runModePayloads, payload)
	return { jestOutput = "jest-output", gameOutput = "[]" }
end

const services = {
	HttpService = HttpService,
	ReplicatedStorage = {
		GetAttribute = function()
			return nil
		end,
		GetAttributeChangedSignal = function()
			return { Connect = function() end }
		end,
	},
	RunService = {
		IsEdit = function()
			return true
		end,
	},
	StudioTestService = StudioTestService,
}
const game = {}
function game:GetService(name)
	assert(services[name], `Unexpected service: {name}`)
	return services[name]
end

const modules = {
	envelope = __ENVELOPE_MODULE__,
	protocol = __PROTOCOL_MODULE__,
	["reconnect-loop"] = __RECONNECT_LOOP_MODULE__,
	["socket-url"] = __SOCKET_URL_MODULE__,
}
const function child(_self, name)
	return modules[name]
end

const script = { FindFirstChild = child, WaitForChild = child }
modules.shared = { WaitForChild = child }

const button = { Click = { Connect = function() end }, Enabled = true }
const plugin = {
	Name = "user_JestRobloxRunner.rbxm",
	Unloading = { Connect = function() end },
	CreateToolbar = function()
		return {
			CreateButton = function()
				return button
			end,
		}
	end,
}
const task = {
	cancel = function() end,
	defer = function(callback)
		callback()
	end,
	delay = function()
		return nil
	end,
}
const Enum = { WebStreamClientType = { WebSocket = "WebSocket" } }

const runPlugin = __PLUGIN__

runPlugin(game, function(module)
	return module
end, script, plugin, task, Enum)
opened()

const Studio = modules.protocol.studio
receive({
	action = Studio.runTestsAction,
	protocolVersion = Studio.protocolVersion,
	requestId = "request-123",
	workspace = { entries = {} },
})

assert(#runModePayloads == 1, "The edit plugin started no run")
assert(
	runModePayloads[1].pluginKey == "user_JestRobloxRunner.rbxm",
	`The run names copy {tostring(runModePayloads[1].pluginKey)}`
)
print("ALL OK")
