--!strict
const CircusHook = require("./circus-hook")

const SLICE_SECONDS = 0.1
const COMPLETION_EVENTS: { [string]: boolean } = {
	test_done = true,
	test_skip = true,
	test_todo = true,
	run_finish = true,
}

export type Options = {
	cancel: (thread) -> (),
	circusState: ModuleScript,
	now: () -> number,
	runtimeClass: unknown,
	yield: () -> (),
}

const module = {}

function module.arm(options: Options): () -> string?
	local active = true
	const parked: { [thread]: boolean } = {}
	local lastYield = options.now()
	const report: CircusHook.Report = {}
	CircusHook.arm({
		circusState = options.circusState,
		runtimeClass = options.runtimeClass,
		report = report,
		installLast = true,
		install = function(addEventHandler)
			addEventHandler(function(_self: unknown, event: CircusHook.Event)
				if not active or not COMPLETION_EVENTS[event.name] then
					return
				end

				if options.now() - lastYield >= SLICE_SECONDS then
					const thread = coroutine.running()
					parked[thread] = true
					options.yield()
					if active then
						parked[thread] = nil
						lastYield = options.now()
					end
				end
			end)
		end,
	})

	return function()
		if not active then
			return nil
		end

		active = false
		CircusHook.disarm(report)
		for thread in parked do
			parked[thread] = nil
			if thread ~= coroutine.running() and coroutine.status(thread) ~= "dead" then
				options.cancel(thread)
			end
		end

		return report.failure
	end
end

return module
