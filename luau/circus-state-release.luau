--!strict
const InstanceResolver = require("./instance-resolver")

const module = {}

const patchedRuntimeClasses: { [any]: boolean } = setmetatable({}, { __mode = "k" }) :: any

local function findCircusTypes(jestModule: ModuleScript): Instance?
	const circusModule =
		InstanceResolver.findSiblingPackage(jestModule, "JestCircus", "jest-circus")
	return if circusModule then InstanceResolver.findCircusModule(circusModule, "types") else nil
end

function module.patch(jestModule: ModuleScript)
	const circusTypes = findCircusTypes(jestModule)
	const runtimeModule =
		InstanceResolver.findSiblingPackage(jestModule, "JestRuntime", "jest-runtime")
	if not circusTypes or not runtimeModule then
		return
	end

	const Runtime = (require :: any)(runtimeModule)
	if patchedRuntimeClasses[Runtime] then
		return
	end

	patchedRuntimeClasses[Runtime] = true
	const originalTeardown = Runtime.teardown
	Runtime.teardown = function(self: any, ...: any): ...any
		const registry = self._internalModuleRegistry
		const entry = if registry then registry:get(circusTypes) else nil
		if entry then
			const stateSymbol = entry.exports.STATE_SYM
			assert(
				stateSymbol ~= nil,
				"jest-circus circus/types exports no STATE_SYM; Jest internals changed"
			)
			_G[stateSymbol] = nil
		end

		return originalTeardown(self, ...)
	end
end

return module
