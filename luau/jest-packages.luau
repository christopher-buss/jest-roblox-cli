--!strict
const InstanceResolver = require("./instance-resolver")

--[=[
	The Jest packages one run's Runtime Hooks reach, found once at the start of
	the run. A field is nil when the run could not find that package.
]=]
export type Packages = {
	circus: Instance?,
	core: Instance?,
	expect: Instance?,
	robloxShared: Instance?,
	runtime: Instance?,
}

const module = {}

--[=[
	Finds the Jest packages beside `jestModule`. Call once per run: a package
	found for an earlier run can belong to a torn-down Jest clone.
]=]
function module.resolve(jestModule: ModuleScript): Packages
	return {
		circus = InstanceResolver.findSiblingPackageWithChild(
			jestModule,
			{ child = "circus", names = { "JestCircus", "jest-circus" } }
		),
		core = InstanceResolver.findSiblingPackageWithChild(
			jestModule,
			{ child = "ReporterDispatcher", names = { "JestCore", "jest-core" } }
		),
		expect = InstanceResolver.findSiblingPackage(jestModule, "Expect", "expect"),
		robloxShared = InstanceResolver.findRobloxShared(jestModule),
		runtime = InstanceResolver.findSiblingPackage(jestModule, "JestRuntime", "jest-runtime"),
	}
end

const function present<T>(instance: T?, name: string): T
	if instance == nil then
		error(`could not find Jest's {name} module`, 0)
	end

	return instance
end

const function asModule(instance: Instance?, name: string): ModuleScript
	return present(
		if instance ~= nil and instance:IsA("ModuleScript") then instance :: ModuleScript else nil,
		name
	)
end

--[=[
	The jest-circus package. Raises a plain cause when the run has none.
]=]
function module.circus(packages: Packages): Instance
	return present(packages.circus, "jest-circus")
end

--[=[
	jest-circus's `circus/state` module. Raises a plain cause when the run has
	none.
]=]
function module.circusState(packages: Packages): ModuleScript
	return asModule(
		InstanceResolver.findCircusModule(module.circus(packages), "state"),
		"jest-circus circus/state"
	)
end

--[=[
	jest-core's `ReporterDispatcher` module. Raises a plain cause when the run
	has none.
]=]
function module.reporterDispatcher(packages: Packages): ModuleScript
	return asModule(
		present(packages.core, "jest-core"):FindFirstChild("ReporterDispatcher"),
		"jest-core ReporterDispatcher"
	)
end

--[=[
	The expect package. Raises a plain cause when the run has none.
]=]
function module.expect(packages: Packages): Instance
	return present(packages.expect, "expect")
end

--[=[
	The RobloxShared package. Raises a plain cause when the run has none.
]=]
function module.robloxShared(packages: Packages): Instance
	return present(packages.robloxShared, "jest-roblox-shared")
end

--[=[
	The jest-runtime package. Raises a plain cause when the run has none.
]=]
function module.runtime(packages: Packages): Instance
	return present(packages.runtime, "jest-runtime")
end

return module
