--!strict
const CircusHook = require("./circus-hook")
const JestPackages = require("./jest-packages")

const BODY_START: { [string]: boolean } = {
	hook_start = true,
	test_fn_start = true,
}
const BODY_SUCCESS: { [string]: string } = {
	hook_success = "hook",
	test_fn_success = "test",
}

export type Options = {
	now: () -> number,
	timeoutMs: number,
}

const module = {}

--[=[
	Fails each test and hook body that passes, but takes longer than `timeoutMs`
	on the `now` clock (in seconds). A body that throws keeps its own error.
]=]
function module.arm(packages: JestPackages.Packages, options: Options): () -> string?
	const timeoutMs = options.timeoutMs
	const report: CircusHook.Report = {}
	CircusHook.arm({
		circusState = JestPackages.circusState(packages),
		runtimeClass = (require :: (unknown) -> unknown)(JestPackages.runtime(packages)),
		report = report,
		install = function(addEventHandler)
			local startedAt = options.now()
			addEventHandler(function(_self: unknown, event: CircusHook.Event)
				if BODY_START[event.name] then
					startedAt = options.now()
					return
				end

				const body = BODY_SUCCESS[event.name]
				if body ~= nil and (options.now() - startedAt) * 1000 > timeoutMs then
					error(`Exceeded timeout of {timeoutMs} ms for a {body}.`, 0)
				end
			end)
		end,
	})

	return function()
		CircusHook.disarm(report)
		return report.failure
	end
end

return module
