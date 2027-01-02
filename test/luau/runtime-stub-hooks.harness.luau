--!nonstrict
-- The spec fills the placeholder globals before the script runs.

const function fail(message: string)
	error(message, 0)
end

const function check(condition: boolean, message: string)
	if not condition then
		fail(message)
	end
end

type FakeInstance = {
	children: { [string]: FakeInstance },
	Destroy: (FakeInstance) -> (),
	FindFirstChild: (FakeInstance, string) -> FakeInstance?,
	isFakeInstance: boolean,
	Name: string,
	Parent: FakeInstance?,
}
type Stub = { Parent: FakeInstance?, Source: string }

const function makeInstance(name: string, parent: FakeInstance?): FakeInstance
	const instance = { Name = name, children = {}, isFakeInstance = true }

	function instance.FindFirstChild(self, childName)
		return self.children[childName]
	end

	function instance.Destroy(self)
		if self.Parent ~= nil then
			self.Parent.children[self.Name] = nil
			self.Parent = nil
		end
	end

	setmetatable(instance, {
		__newindex = function(self, key, value)
			if key == "Parent" then
				rawset(self, "parentRef", value)
				if value ~= nil then
					value.children[self.Name] = self
				end

				return
			end

			rawset(self, key, value)
		end,
		__index = function(self, key)
			if key == "Parent" then
				return rawget(self, "parentRef")
			end

			return nil
		end,
	})
	if parent ~= nil then
		instance.Parent = parent
	end

	return instance
end

local replicatedStorage

const function makeTree(): (FakeInstance, FakeInstance)
	replicatedStorage = makeInstance("ReplicatedStorage", nil)
	return makeInstance("shared", replicatedStorage), makeInstance("server", replicatedStorage)
end

local guidCounter = 0
const game = {
	GetService = function(_self, name)
		check(name == "HttpService", `unexpected service {name}`)
		return {
			GenerateGUID = function()
				guidCounter += 1
				return `guid-{guidCounter}`
			end,
		}
	end,
	FindService = function(_self, name)
		if name == "ReplicatedStorage" then
			return replicatedStorage
		end

		return nil
	end,
}

const Instance = {
	new = function(className)
		check(className == "ModuleScript", `unexpected class {className}`)
		return makeInstance("", nil)
	end,
}

const _G = {}

const RuntimeStubHooks = __MODULE__

const function requireStub(stub: Stub): unknown
	const key, rest = string.match(stub.Source, '^return _G%["([^"]+)"%](.*)$')
	check(key ~= nil, `unrecognised stub source: {stub.Source}`)
	local value = _G[key]
	for kind, token in string.gmatch(rest, "([%.%[])([%w_]+)") do
		value = value[if kind == "[" then tonumber(token) else token]
	end

	return value
end

const function readConfigFileAndSetRootDir(stub: Stub): { [string]: unknown }
	const config = requireStub(stub)
	if type(config.rootDir) ~= "table" or not config.rootDir.isFakeInstance then
		config.rootDir = stub.Parent
	end

	return config
end

do
	const shared, server = makeTree()
	const hooks, cleanupAll = RuntimeStubHooks.create({
		{ "ReplicatedStorage/shared", "ReplicatedStorage/server" },
	})
	const cfg = { testMatch = { "**/*.spec" } }
	hooks.beforeConfig(cfg, 1)

	const sharedConfig = readConfigFileAndSetRootDir(shared:FindFirstChild("jest.config"))
	const serverConfig = readConfigFileAndSetRootDir(server:FindFirstChild("jest.config"))
	check(sharedConfig.rootDir == shared, "shared stub rootDir is not its mount")
	check(serverConfig.rootDir == server, "server stub rootDir is not its mount")
	check(serverConfig.testMatch == cfg.testMatch, "stub config lost session fields")

	hooks.afterConfig(cfg, 1)
	check(shared:FindFirstChild("jest.config") == nil, "shared stub survived cleanup")
	check(server:FindFirstChild("jest.config") == nil, "server stub survived cleanup")
	cleanupAll()
end

do
	const shared, server = makeTree()
	const userRoot = makeInstance("userRoot", nil)
	const hooks, cleanupAll = RuntimeStubHooks.create({
		{ "ReplicatedStorage/shared", "ReplicatedStorage/server" },
	})
	const cfg = { rootDir = userRoot }
	hooks.beforeConfig(cfg, 1)

	const sharedConfig = readConfigFileAndSetRootDir(shared:FindFirstChild("jest.config"))
	const serverConfig = readConfigFileAndSetRootDir(server:FindFirstChild("jest.config"))
	check(sharedConfig.rootDir == userRoot, "user rootDir overwritten on shared")
	check(serverConfig.rootDir == userRoot, "user rootDir overwritten on server")
	cleanupAll()
	check(shared:FindFirstChild("jest.config") == nil, "cleanupAll left a stub")
end

print("ALL OK")
