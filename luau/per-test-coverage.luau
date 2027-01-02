--!strict
const Attribution = require("./coverage-attribution")
const CircusHook = require("./circus-hook")
const dataModelPath = require("./data-model-path")

type MatcherState = { currentTestName: string?, testPath: Instance? }
export type HitTable = Attribution.HitTableByFile
export type Record = {
	delta: Attribution.CoverageDeltaByFile,
	testCaseId: string,
	testFilePath: string,
}

export type Installation = {
	failure: string?,
	records: { Record },
}

export type ArmOptions = {
	circusState: ModuleScript,
	getCoverage: () -> HitTable,
	getMatcherState: (requireInternal: CircusHook.RequireInternal) -> MatcherState,
	runtimeClass: unknown,
}

const module = {}

local armedInstallation: Installation? = nil

function module.install(
	addEventHandler: CircusHook.AddEventHandler,
	getMatcherState: () -> MatcherState,
	getCoverage: () -> HitTable,
	installation: Installation
)
	local before: HitTable? = nil
	const recordIndexByTest: { [unknown]: number } = {}

	-- pcall: circus does not guard handlers; a throw rejects the run.
	addEventHandler(function(_self: unknown, event: CircusHook.Event)
		const ok, err = pcall(function()
			if event.name == "test_start" then
				before = Attribution.snapshot(getCoverage())
			elseif event.name == "test_done" then
				if before == nil then
					return
				end

				const delta = Attribution.diff(before, getCoverage())
				before = nil

				const state = getMatcherState()
				const records = installation.records
				const index = recordIndexByTest[event.test] or #records + 1
				records[index] = {
					delta = delta,
					testCaseId = state.currentTestName or "",
					testFilePath = if state.testPath then dataModelPath(state.testPath) else "",
				}
				recordIndexByTest[event.test] = index
			end
		end)
		if not ok and installation.failure == nil then
			installation.failure = tostring(err)
		end
	end)
end

function module.arm(options: ArmOptions): Installation
	-- Disarm first: the standing per-file hook serves every armed consumer.
	module.disarm()

	const installation: Installation = { failure = nil, records = {} }

	CircusHook.arm({
		circusState = options.circusState,
		install = function(addEventHandler, _requireCircus, requireInternal)
			module.install(addEventHandler, function()
				return options.getMatcherState(requireInternal)
			end, options.getCoverage, installation)
		end,
		report = installation,
		runtimeClass = options.runtimeClass,
	})

	armedInstallation = installation
	return installation
end

function module.disarm()
	if armedInstallation ~= nil then
		CircusHook.disarm(armedInstallation)
		armedInstallation = nil
	end
end

return module
