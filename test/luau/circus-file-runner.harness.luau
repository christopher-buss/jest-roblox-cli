--!nonstrict
-- The spec fills the placeholder globals before the script runs.

const RuntimeClass = { setGlobalsForRuntime = function() end }
const Circus = {}
const CircusModule = {}
const RuntimeModule = {}
const StateModule = {
	IsA = function(_self, className)
		return className == "ModuleScript"
	end,
}

const function require(target)
	if target == "./instance-resolver" then
		return {
			findCircusModule = function()
				return StateModule
			end,
		}
	end

	if target == CircusModule then
		return Circus
	end

	if target == RuntimeModule then
		return RuntimeClass
	end

	error(`unstubbed require: {tostring(target)}`, 0)
end

const CircusFileRunner = __MODULE__

const function settled(ok: boolean, value: unknown)
	const promise = { ok = ok, value = value }

	const function chain(handler, input)
		const ran, result = pcall(handler, input)
		if ran and type(result) == "table" and result.andThen ~= nil then
			return result
		end

		return settled(ran, result)
	end

	function promise:andThen(onResolve, onReject)
		const handler = if ok then onResolve else onReject
		return if handler == nil then self else chain(handler, value)
	end

	function promise:catch(onReject)
		return if ok then self else chain(onReject, value)
	end

	return promise
end

const testPath = { Name = "a.spec", Parent = { Name = "Service", Parent = { Name = "game" } } }

const function runFile(options: { finishError: string?, ok: boolean, value: unknown })
	const events = {}
	const received = {}
	Circus.runner = function(...)
		table.insert(events, "run")
		received.count = select("#", ...)
		received.last = select(received.count, ...)
		return settled(options.ok, options.value)
	end

	const stop = CircusFileRunner.arm(
		{ circus = CircusModule, runtime = RuntimeModule },
		function() end,
		function(file)
			table.insert(events, `start {file}`)
		end,
		function()
			table.insert(events, "finish")
			if options.finishError ~= nil then
				error(options.finishError, 0)
			end
		end
	)
	const result = Circus.runner({}, {}, {}, {}, testPath, nil, "extra")
	stop()

	assert(received.count == 7 and received.last == "extra", "every argument reaches the runner")
	const order = table.concat(events, ", ")
	assert(order == "start Service/a.spec, run, finish", `the file finishes once, got: {order}`)
	return result
end

const passed = runFile({ ok = true, value = "file result" })
assert(passed.ok and passed.value == "file result", "the file result passes through")

const failed = runFile({ ok = false, value = "runner failed" })
assert(not failed.ok and failed.value == "runner failed", "a rejection passes through")

for _, ok in { true, false } do
	const broken = runFile({ finishError = "finish failed", ok = ok, value = "settled" })
	assert(not broken.ok and broken.value == "finish failed", "a finish error rejects the file")
end

print("ALL OK")
