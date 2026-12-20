--!strict
const InstanceResolver = require("./instance-resolver")

const module = {}

type RequireModule = (self: unknown, moduleName: unknown, ...unknown) -> ...unknown

type RuntimeClass = { requireModule: RequireModule }

export type PatchState = {
	bound: { [Instance]: boolean },
	globals: { [unknown]: unknown },
	originalRequireModule: RequireModule,
	Runtime: RuntimeClass,
}

const function findRuntimeLib(moduleScript: Instance): Instance?
	local ancestor = moduleScript.Parent
	while ancestor do
		const parent = ancestor.Parent
		if ancestor.Name == "node_modules" and parent then
			const runtimeLib = parent:FindFirstChild("RuntimeLib")
			if runtimeLib then
				return runtimeLib
			end
		end

		ancestor = parent
	end

	return nil
end

type PatchOptions = {
	globals: { [unknown]: unknown },
	jestModule: ModuleScript,
	setupFiles: { Instance }?,
	setupFilesAfterEnv: { Instance }?,
}

function module.patch(options: PatchOptions): PatchState?
	const runtimeLibs: { [Instance]: Instance } = {}
	for _, list in { options.setupFiles or {}, options.setupFilesAfterEnv or {} } do
		for _, moduleScript in list do
			const runtimeLib = findRuntimeLib(moduleScript)
			if runtimeLib then
				runtimeLibs[moduleScript] = runtimeLib
			end
		end
	end

	if not next(runtimeLibs) then
		return nil
	end

	const jestRuntimeModule =
		InstanceResolver.findSiblingPackage(options.jestModule, "JestRuntime", "jest-runtime")
	if not jestRuntimeModule then
		warn("Could not find JestRuntime; package setup files run without RuntimeLib")
		return nil
	end

	const Runtime = (require :: (unknown) -> unknown)(jestRuntimeModule) :: RuntimeClass
	const originalRequireModule = Runtime.requireModule
	const state: PatchState = {
		bound = {},
		globals = options.globals,
		originalRequireModule = originalRequireModule,
		Runtime = Runtime,
	}

	Runtime.requireModule = function(self: unknown, moduleName: unknown, ...: unknown): ...unknown
		const runtimeLib = typeof(moduleName) == "Instance" and runtimeLibs[moduleName]
		if runtimeLib then
			options.globals[moduleName] = originalRequireModule(self, runtimeLib)
			state.bound[moduleName] = true
		end

		return originalRequireModule(self, moduleName, ...)
	end

	return state
end

function module.unpatch(state: PatchState?)
	if not state then
		return
	end

	state.Runtime.requireModule = state.originalRequireModule
	for moduleScript in state.bound do
		state.globals[moduleScript] = nil
	end
end

return module
