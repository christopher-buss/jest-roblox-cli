--!strict
const HttpService = game:GetService("HttpService")

const module = {}

type Config = { [string]: unknown }

export type Hooks = {
	afterConfig: (cfg: Config, index: number) -> (),
	beforeConfig: (cfg: Config, index: number) -> (),
}

const function findInstance(path: string): Instance
	const parts = string.split(path, "/")
	local current: Instance? = game:FindService(parts[1])
	assert(current, `service not found: {parts[1]}`)
	for index = 2, #parts do
		current = current:FindFirstChild(parts[index])
		assert(current, `missing segment '{parts[index]}' in {path}`)
	end

	return current
end

-- `runtimeStubMounts` is parallel to the configs; iterate it, not
-- `cfg.projects`, or stubs land over user-authored configs.
function module.create(runtimeStubMounts: { { string } }): (Hooks, () -> ())
	const sessionKey = `__JEST_ROBLOX_RT_{HttpService:GenerateGUID(false):gsub("-", "")}`
	assert(_G[sessionKey] == nil, "Session key collision: re-entrant run detected")
	_G[sessionKey] = { configs = {} }

	const injectedPerConfig: { [number]: { Instance } } = {}

	const function injectStubsForConfig(
		cfg: Config,
		configIndex: number,
		injectionPaths: { string }
	)
		const sessionTable = _G[sessionKey]
		const mountConfigs = {}
		sessionTable.configs[configIndex] = mountConfigs
		-- Register the slot before parenting, so cleanup finds partial stubs.
		const injected: { Instance } = {}
		injectedPerConfig[configIndex] = injected

		for mountIndex, projectPath in injectionPaths do
			const leaf = findInstance(projectPath)
			assert(
				leaf:FindFirstChild("jest.config") == nil,
				`Structural collision: jest.config already exists under {projectPath}. This may be a user-authored config not declared as a string entry, a rojo tree mapping, or a model-file mount.`
			)
			const stub = Instance.new("ModuleScript")
			stub.Name = "jest.config"
			-- Jest sets rootDir on the required table in place, so a shared table
			-- would pin every mount to the first mount's rootDir.
			mountConfigs[mountIndex] = table.clone(cfg)
			stub.Source = string.format(
				'return _G["%s"].configs[%d][%d]',
				sessionKey,
				configIndex,
				mountIndex
			)
			stub.Parent = leaf
			-- Record right after parenting, so a later failure does not strand it.
			table.insert(injected, stub)
		end
	end

	const function cleanupStubsForConfig(configIndex: number)
		const injected = injectedPerConfig[configIndex]
		if injected ~= nil then
			for _, inst in injected do
				-- One failed Destroy must not strand the other stubs.
				pcall(function()
					inst:Destroy()
				end)
			end

			injectedPerConfig[configIndex] = nil
		end

		const sessionTable = _G[sessionKey]
		if sessionTable ~= nil then
			sessionTable.configs[configIndex] = nil
		end
	end

	const function cleanupAll()
		for index in injectedPerConfig do
			cleanupStubsForConfig(index)
		end

		_G[sessionKey] = nil
	end

	const hooks: Hooks = {
		beforeConfig = function(cfg: Config, index: number)
			injectStubsForConfig(cfg, index, runtimeStubMounts[index] or {})
		end,
		afterConfig = function(_cfg: Config, index: number)
			cleanupStubsForConfig(index)
		end,
	}

	return hooks, cleanupAll
end

return module
