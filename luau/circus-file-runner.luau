--!strict
const CircusHook = require("./circus-hook")
const JestPackages = require("./jest-packages")
const dataModelPath = require("./data-model-path")

type CircusFn = (...unknown) -> ...unknown
type Promise = {
	andThen: (self: Promise, onResolve: CircusFn, onReject: CircusFn) -> Promise,
}
type Runner = (unknown, unknown, unknown, unknown, Instance, ...unknown) -> Promise
type Circus = { runner: Runner }

const module = {}

function module.arm(
	packages: JestPackages.Packages,
	install: CircusHook.Installer,
	startFile: (string) -> (),
	finishFile: () -> ()
): () -> string?
	const state = JestPackages.circusState(packages)
	const runtimeModule = JestPackages.runtime(packages)

	const requireModule = require :: (unknown) -> unknown
	const circus = requireModule(JestPackages.circus(packages)) :: Circus
	const original = circus.runner
	assert(typeof(original) == "function", "jest-circus exposes no runner")
	const report: CircusHook.Report = {}
	CircusHook.arm({
		circusState = state,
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
