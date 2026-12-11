--!strict
export type Event = { name: string, test: unknown }

export type EventHandler = (self: unknown, event: Event, state: unknown) -> ()

export type AddEventHandler = (handler: EventHandler) -> ()

export type Installer = (addEventHandler: AddEventHandler) -> ()

export type Report = {
	failure: string?,
}

export type ArmOptions = {
	circusState: ModuleScript,
	install: Installer,
	installLast: boolean?,
	report: Report,
	runtimeClass: unknown,
}

const WEAK_KEYS = { __mode = "k" }

type WeakSet = typeof(setmetatable({} :: { [unknown]: boolean }, WEAK_KEYS))

type ArmedEntry = {
	installed: WeakSet,
	options: ArmOptions,
}

const module = {}

const armedEntries: { [Report]: ArmedEntry } = {}
type Runtime = {
	requireInternalModule: (self: Runtime, module: ModuleScript) -> { addEventHandler: unknown },
}

type RuntimeClass = {
	setGlobalsForRuntime: (self: Runtime, ...unknown) -> (),
}

const patchedRuntimeClasses = setmetatable({} :: { [unknown]: boolean }, WEAK_KEYS)

const function serve(report: Report, entry: ArmedEntry, runtime: Runtime)
	if entry.installed[runtime] then
		return
	end

	entry.installed[runtime] = true

	const ok, err = pcall(function()
		const circusState = runtime:requireInternalModule(entry.options.circusState)
		const addEventHandler = circusState.addEventHandler
		assert(
			typeof(addEventHandler) == "function",
			"jest-circus circus/state exposes no addEventHandler"
		)

		entry.options.install(addEventHandler :: AddEventHandler)
	end)

	if not ok and report.failure == nil then
		report.failure = tostring(err)
	end
end

const function installInto(runtime: Runtime)
	for report, entry in armedEntries do
		if not entry.options.installLast then
			serve(report, entry, runtime)
		end
	end

	for report, entry in armedEntries do
		if entry.options.installLast then
			serve(report, entry, runtime)
		end
	end
end

-- Left patched: re-patching per run would restore a stale wrapper.
const function patchRuntimeClass(runtimeClass: RuntimeClass)
	if patchedRuntimeClasses[runtimeClass] then
		return
	end

	const original = runtimeClass.setGlobalsForRuntime
	assert(typeof(original) == "function", "JestRuntime exposes no setGlobalsForRuntime")
	patchedRuntimeClasses[runtimeClass] = true

	runtimeClass.setGlobalsForRuntime = function(self: Runtime, ...: unknown)
		original(self, ...)
		installInto(self)
	end
end

function module.arm(options: ArmOptions)
	patchRuntimeClass(options.runtimeClass :: RuntimeClass)

	armedEntries[options.report] = {
		installed = setmetatable({}, WEAK_KEYS),
		options = options,
	}
end

function module.disarm(report: Report)
	armedEntries[report] = nil
end

return module
