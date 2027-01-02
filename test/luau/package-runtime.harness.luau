--!nonstrict
-- The spec fills the placeholder globals before the script runs.

const function check(condition: boolean, message: string)
	if not condition then
		error(message, 0)
	end
end

type FakeInstance = {
	children: { [string]: FakeInstance },
	FindFirstChild: (FakeInstance, string) -> FakeInstance?,
	Name: string,
	Parent: FakeInstance?,
}

const function makeInstance(name: string, parent: FakeInstance?): FakeInstance
	const instance = { Name = name, Parent = parent, children = {} }

	function instance.FindFirstChild(self, childName)
		return self.children[childName]
	end

	if parent then
		parent.children[name] = instance
	end

	return instance
end

const JestRuntimeModule = makeInstance("JestRuntime", nil)
const PACKAGES = { runtime = JestRuntimeModule }
const NO_RUNTIME = "could not find Jest's jest-runtime module"
const RuntimeClass = {}

const function typeof(value)
	if type(value) == "table" and value.Name ~= nil then
		return "Instance"
	end

	return type(value)
end

const stubs = {
	["./jest-packages"] = {
		runtime = function(packages)
			if packages.runtime == nil then
				error(NO_RUNTIME, 0)
			end

			return packages.runtime
		end,
	},
}

const function require(target)
	if target == JestRuntimeModule then
		return RuntimeClass
	end

	const stub = stubs[target]
	check(stub ~= nil, `unstubbed require: {tostring(target)}`)
	return stub
end

const PackageRuntime = __MODULE__

const function installRecorder()
	const required = {}
	const original = function(self, moduleScript)
		table.insert(required, { self = self, moduleScript = moduleScript })
		return { loaded = moduleScript }
	end

	RuntimeClass.requireModule = original
	return required, original
end

const function makePackageTree()
	const include = makeInstance("rbxts_include", makeInstance("ReplicatedStorage", nil))
	const runtimeLib = makeInstance("RuntimeLib", include)
	const nodeModules = makeInstance("node_modules", include)
	const setup = makeInstance("out", makeInstance("pkg", makeInstance("@rbxts", nodeModules)))
	return setup, runtimeLib
end

do
	const required, original = installRecorder()
	const globals = {}
	const setup, runtimeLib = makePackageTree()
	const other = makeInstance("other", nil)
	const runtime = {}
	const state =
		PackageRuntime.patch({ globals = globals, packages = PACKAGES, setupFiles = { setup } })

	check(state ~= nil, "patches when a setup file sits under node_modules")
	RuntimeClass.requireModule(runtime, setup)
	check(globals[setup].loaded == runtimeLib, "binds a package setup file to its RuntimeLib")
	check(
		required[1].self == runtime and required[2].moduleScript == setup,
		"loads RuntimeLib through the same runtime before the setup file"
	)

	const first = globals[setup]
	RuntimeClass.requireModule(runtime, setup)
	check(globals[setup] ~= first, "rebinds the setup file on each require")

	RuntimeClass.requireModule(runtime, other)
	check(globals[other] == nil and #required == 5, "passes other modules through unbound")

	PackageRuntime.unpatch(state)
	check(RuntimeClass.requireModule == original, "unpatch restores requireModule")
	check(globals[setup] == nil, "unpatch clears the globals it set")
end

do
	installRecorder()
	const globals = {}
	const outer = makeInstance("rbxts_include", nil)
	const runtimeLib = makeInstance("RuntimeLib", outer)
	const vendor = makeInstance("vendor", makeInstance("node_modules", outer))
	const setup = makeInstance("setup", makeInstance("node_modules", vendor))
	const state = PackageRuntime.patch({
		globals = globals,
		packages = PACKAGES,
		setupFilesAfterEnv = { setup },
	})

	RuntimeClass.requireModule({}, setup)
	check(
		globals[setup].loaded == runtimeLib,
		"walks past a node_modules folder with no RuntimeLib beside it"
	)
	PackageRuntime.unpatch(state)
end

do
	const _, original = installRecorder()
	const shared = makeInstance("shared", makeInstance("ReplicatedStorage", nil))
	makeInstance("RuntimeLib", shared)
	const outside = makeInstance("setup", shared)
	const parentless = makeInstance("setup", makeInstance("node_modules", nil))
	const state = PackageRuntime.patch({
		globals = {},
		packages = PACKAGES,
		setupFiles = { outside },
		setupFilesAfterEnv = { parentless },
	})

	check(
		state == nil and RuntimeClass.requireModule == original,
		"does not patch for setup files outside a node_modules with RuntimeLib"
	)
end

do
	const _, original = installRecorder()
	const setup = makePackageTree()
	const ok, err =
		pcall(PackageRuntime.patch, { globals = {}, packages = {}, setupFiles = { setup } })

	check(not ok and err == NO_RUNTIME, "raises the plain cause without JestRuntime")
	check(RuntimeClass.requireModule == original, "and patches nothing")
end

print("ALL OK")
