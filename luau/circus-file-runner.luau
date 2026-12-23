--!strict
const CircusHook = require("./circus-hook")
const InstanceResolver = require("./instance-resolver")
const dataModelPath = require("./data-model-path")

type CircusFn = (...unknown) -> ...unknown
type Promise = {
	andThen: (self: Promise, onResolve: CircusFn, onReject: CircusFn) -> Promise,
}
type Runner = (unknown, unknown, unknown, unknown, Instance, ...unknown) -> Promise
type Circus = { runner: Runner }

const module = {}

function module.arm(
	jestModule: ModuleScript,
	install: CircusHook.Installer,
	startFile: (string) -> (),
	finishFile: () -> ()
): () -> string?
	const circusModule = InstanceResolver.findSiblingPackageWithChild(
		jestModule,
		{ child = "circus", names = { "JestCircus", "jest-circus" } }
	)
	const runtimeModule =
		InstanceResolver.findSiblingPackage(jestModule, "JestRuntime", "jest-runtime")
	assert(
		circusModule and runtimeModule,
		"could not resolve the jest-circus / jest-runtime packages"
	)

	const state = InstanceResolver.findCircusModule(circusModule, "state")
	assert(state and state:IsA("ModuleScript"), "jest-circus exposes no circus/state module")

	const requireModule = require :: (unknown) -> unknown
	const circus = requireModule(circusModule) :: Circus
	const original = circus.runner
	assert(typeof(original) == "function", "jest-circus exposes no runner")
	const report: CircusHook.Report = {}
	CircusHook.arm({
		circusState = state :: ModuleScript,
		install = install,
		report = report,
		runtimeClass = requireModule(runtimeModule),
	})

	circus.runner = function(globalConfig, config, environment, runtime, testPath, ...)
		startFile(dataModelPath(testPath))
		const promise = original(globalConfig, config, environment, runtime, testPath, ...)
		-- Not `finally`: it resolves with the handler's value, not the result.
		return promise:andThen(function(...)
			finishFile()
			return ...
		end, function()
			finishFile()
			return promise
		end)
	end

	return function()
		circus.runner = original
		CircusHook.disarm(report)
		return report.failure
	end
end

return module
