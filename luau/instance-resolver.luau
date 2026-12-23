--!strict
const ReplicatedStorage = game:GetService("ReplicatedStorage")

const Protocol = require("./protocol")
const RunnerError = require("./runner-error")

const module = {}

function module.findInstance(path: string): Instance
	const parts = string.split(path, "/")

	local success, current = pcall(function()
		return game:FindService(parts[1])
	end)
	if not success or current == nil then
		RunnerError.raise(
			Protocol.errorCodes.ServiceNotFound,
			`Failed to find service {parts[1]}: {current}`
		)
	end

	for i = 2, #parts do
		assert(current, `Failed to find '{parts[i - 1]}' in path {path}`)
		current = current:FindFirstChild(parts[i])
	end

	assert(current, `Failed to find instance at path {path}`)

	return current
end

function module.getJest(config: { jestPath: string? }): ModuleScript
	const jestPath = config.jestPath
	if jestPath then
		const found, instance = pcall(module.findInstance, jestPath)
		if not found and RunnerError.codeOf(instance) ~= nil then
			error(instance, 0)
		end

		if not found then
			RunnerError.raise(
				Protocol.errorCodes.JestPathUnresolved,
				`Failed to find Jest instance at path {jestPath}: {instance}`
			)
		end

		if not instance:IsA("ModuleScript") then
			RunnerError.raise(
				Protocol.errorCodes.JestPathUnresolved,
				`Instance at path {jestPath} is not a ModuleScript`
			)
		end

		return instance :: ModuleScript
	end

	const jestInstance = ReplicatedStorage:FindFirstChild("Jest", true)
	if jestInstance == nil then
		RunnerError.raise(
			Protocol.errorCodes.JestNotFound,
			"Failed to find Jest instance in ReplicatedStorage"
		)
	end

	if not (jestInstance :: Instance):IsA("ModuleScript") then
		RunnerError.raise(
			Protocol.errorCodes.JestNotFound,
			"Jest instance in ReplicatedStorage is not a ModuleScript"
		)
	end

	return jestInstance :: ModuleScript
end

function module.findRobloxShared(jestModule: ModuleScript): Instance?
	const parent = jestModule.Parent
	if parent then
		local found = parent:FindFirstChild("RobloxShared")
			or parent:FindFirstChild("jest-roblox-shared")
		if found then
			return found
		end

		if parent.Parent then
			found = parent.Parent:FindFirstChild("RobloxShared")
				or parent.Parent:FindFirstChild("jest-roblox-shared")
			if found then
				return found
			end
		end
	end

	return game:FindFirstChild("RobloxShared", true)
end

--[=[
	Finds one of Jest's sibling packages by any of `...` names: beside Jest,
	then beside Jest's parent, then anywhere in the game.
]=]
function module.findSiblingPackage(jestModule: ModuleScript, ...: string): Instance?
	const parent = jestModule.Parent
	if parent then
		for _, name in { ... } do
			const found = parent:FindFirstChild(name)
			if found then
				return found
			end
		end

		if parent.Parent then
			for _, name in { ... } do
				const found = parent.Parent:FindFirstChild(name)
				if found then
					return found
				end
			end
		end
	end

	for _, name in { ... } do
		const found = game:FindFirstChild(name, true)
		if found then
			return found
		end
	end

	return nil
end

export type PackageWithChildOptions = {
	child: string,
	names: { string },
}

--[=[
	Like `findSiblingPackage`, but accepts only a package with a child named
	`child`, and searches an `_Index` folder beside Jest before the game.
]=]
function module.findSiblingPackageWithChild(
	jestModule: ModuleScript,
	options: PackageWithChildOptions
): Instance?
	const names = options.names
	const function hasChild(candidate: Instance): boolean
		return candidate:FindFirstChild(options.child) ~= nil
	end

	const parent = jestModule.Parent
	for _, scope in { parent, if parent then parent.Parent else nil } do
		for _, name in names do
			for _, candidate in scope:GetChildren() do
				if candidate.Name == name and hasChild(candidate) then
					return candidate
				end
			end
		end
	end

	const index = if parent then parent:FindFirstChild("_Index") else nil
	for _, scope in { index, game } do
		for _, candidate in scope:GetDescendants() do
			if table.find(names, candidate.Name) and hasChild(candidate) then
				return candidate
			end
		end
	end

	return nil
end

function module.findCircusModule(circusPackage: Instance, name: string): Instance?
	const circus = circusPackage:FindFirstChild("circus")
	return if circus then circus:FindFirstChild(name) else nil
end

return module
