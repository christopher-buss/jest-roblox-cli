--!strict
const CircusHook = require("./circus-hook")
const JestPackages = require("./jest-packages")
const dataModelPath = require("./data-model-path")

type CircusFn = (...unknown) -> ...unknown
type Promise = {
	andThen: (self: Promise, onResolve: CircusFn) -> Promise,
	catch: (self: Promise, onReject: CircusFn) -> Promise,
}
type Runner = (...unknown) -> Promise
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

	circus.runner = function(...)
		const testPath = select(5, ...)
		startFile(dataModelPath(testPath :: Instance))
		const promise = original(...)
		-- Not `finally`: it resolves with the handler's value, not the result.
		return promise:catch(function() end):andThen(function()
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
