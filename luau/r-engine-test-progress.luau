--!strict
const HttpService = game:GetService("HttpService")
const CircusFileRunner = require("./circus-file-runner")
const CircusHook = require("./circus-hook")
const CircusTestIndex = require("./circus-test-index")
const InstanceResolver = require("./instance-resolver")
const Progress = require("./r-engine-protocol")
const dataModelPath = require("./data-model-path")

type FileResult = { [string]: unknown }
type OnFileResult = (unknown, { script: Instance }, FileResult, unknown) -> unknown
type Dispatcher = { onTestFileResult: OnFileResult }
type Options = {
	fileSnapshotWrites: { [string]: string }?,
	hostElapsedSeconds: (() -> number)?,
	prefix: string,
}

const module = {}

const function install(addEventHandler: CircusHook.AddEventHandler, emit: ({ unknown }) -> ())
	const tests: { [unknown]: { name: string, position: number } } = {}

	addEventHandler(function(_self: unknown, event: CircusHook.Event, state: unknown)
		if event.name == "run_start" then
			CircusTestIndex.visit(state, function(test, name, position)
				tests[test] = { name = name, position = position }
			end)
		elseif event.name == "test_start" then
			const test = tests[event.test]
			if test ~= nil then
				emit({ Progress.TestStart, test.name, test.position })
			end
		elseif
			event.name == "test_done"
			or event.name == "test_skip"
			or event.name == "test_todo"
		then
			const test = tests[event.test]
			if test ~= nil then
				emit({ Progress.TestEnd, test.position })
			end
		end
	end)
end

const function armResults(
	jestModule: ModuleScript,
	emit: ({ unknown }) -> (),
	fileSnapshotWrites: { [string]: string }?
): () -> ()
	const core = InstanceResolver.findSiblingPackageWithChild(
		jestModule,
		{ child = "ReporterDispatcher", names = { "JestCore", "jest-core" } }
	)
	const dispatcherModule = if core then core:FindFirstChild("ReporterDispatcher") else nil
	assert(
		dispatcherModule and dispatcherModule:IsA("ModuleScript"),
		"could not resolve Jest's ReporterDispatcher"
	)

	const dispatcher = (
		(require :: (unknown) -> unknown)(dispatcherModule) :: { default: Dispatcher }
	).default
	const original = dispatcher.onTestFileResult
	dispatcher.onTestFileResult = function(self, test, result, aggregate)
		const file = table.clone(result)
		file.testFilePath = dataModelPath(test.script)
		file.console = nil
		file.coverage = nil
		if fileSnapshotWrites ~= nil and next(fileSnapshotWrites) ~= nil then
			file.snapshotWrites = fileSnapshotWrites
		end

		emit({ Progress.FileResult, file })
		if fileSnapshotWrites ~= nil then
			table.clear(fileSnapshotWrites)
		end

		return original(self, test, result, aggregate)
	end

	return function()
		dispatcher.onTestFileResult = original
	end
end

function module.arm(jestModule: ModuleScript, options: Options): () -> string?
	local readClock = options.hostElapsedSeconds
	const function emit(fields: { unknown })
		print(options.prefix .. HttpService:JSONEncode(fields))
	end

	const function emitBoundary(fields: { unknown })
		if readClock ~= nil then
			const ok, seconds = pcall(readClock)
			if ok then
				table.insert(fields, seconds)
			else
				readClock = nil
			end
		end

		emit(fields)
	end

	const stopRunner = CircusFileRunner.arm(jestModule, function(addEventHandler)
		install(addEventHandler, emitBoundary)
	end, function(file)
		emitBoundary({ Progress.FileStart, file })
	end, function()
		emitBoundary({ Progress.FileEnd })
	end)
	const ok, stopResults = pcall(armResults, jestModule, emit, options.fileSnapshotWrites)
	if not ok then
		stopRunner()
		error(stopResults, 0)
	end

	return function()
		stopResults()
		return stopRunner()
	end
end

return module
