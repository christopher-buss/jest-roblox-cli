--!nonstrict
-- The spec fills the placeholder globals before the script runs.
const CircusHook = __HOOK__
const STATE = {}
const Runtime = {}
function Runtime.setGlobalsForRuntime() end

const RUNTIME_MODULE = {}
const JestPackages = {
	circusState = function()
		return STATE
	end,
	runtime = function()
		return RUNTIME_MODULE
	end,
}

const function require(target)
	if target == "./circus-hook" then
		return CircusHook
	end

	if target == "./jest-packages" then
		return JestPackages
	end

	assert(target == RUNTIME_MODULE, "unexpected dependency")
	return Runtime
end

const BodyTimeout = __MODULE__

local now = 0
const function openFile()
	const handlers = {}
	const runtime = {
		requireInternalModule = function()
			return {
				addEventHandler = function(handler)
					table.insert(handlers, handler)
				end,
			}
		end,
	}
	Runtime.setGlobalsForRuntime(runtime)
	return function(name: string)
		for _, handler in handlers do
			handler(nil, { name = name })
		end
	end
end

const function runBody(dispatch, body: { finish: string, seconds: number, start: string })
	dispatch(body.start)
	now += body.seconds
	return pcall(dispatch, body.finish)
end

const stop = BodyTimeout.arm({}, {
	now = function()
		return now
	end,
	timeoutMs = 100,
})
const dispatch = openFile()

const TEST = { start = "test_fn_start", finish = "test_fn_success" }
const HOOK = { start = "hook_start", finish = "hook_success" }

const function check(body, seconds: number, expected: string?)
	const ok, message =
		runBody(dispatch, { start = body.start, finish = body.finish, seconds = seconds })
	assert(ok == (expected == nil), `{body.finish} after {seconds}s: {tostring(message)}`)
	assert(expected == nil or message == expected, tostring(message))
end

check(TEST, 0.0625)
check(TEST, 0.125, "Exceeded timeout of 100 ms for a test.")
check(HOOK, 0.0625)
check(HOOK, 0.125, "Exceeded timeout of 100 ms for a hook.")
check(TEST, 0.0625)
check({ start = "test_fn_start", finish = "test_fn_failure" }, 5)
check({ start = "test_start", finish = "test_done" }, 5)

const exact = BodyTimeout.arm({}, {
	now = function()
		return now
	end,
	timeoutMs = 125,
})
assert(stop() == nil)
const exactDispatch = openFile()
assert(
	runBody(exactDispatch, { start = "test_fn_start", finish = "test_fn_success", seconds = 0.125 }),
	"a body that takes the exact limit passes"
)
assert(exact() == nil)
const later = openFile()
assert(
	runBody(later, { start = "test_fn_start", finish = "test_fn_success", seconds = 5 }),
	"a disarmed limit fails nothing"
)

print("ALL OK")
