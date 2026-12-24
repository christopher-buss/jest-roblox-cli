--!strict
const QUEUE_TTL_SECONDS = require("../protocol").limits.queueTtlSeconds

const module = {}

const SIGNAL_KEY = "signal"

module.SIGNAL_KEY = SIGNAL_KEY

export type SignalMap = {
	GetAsync: (self: SignalMap, key: string) -> unknown,
	SetAsync: (self: SignalMap, key: string, value: unknown, expiration: number) -> ...unknown,
}

export type Options = {
	enabled: boolean?,
	map: SignalMap?,
	ttlSeconds: number?,
}

export type State = {
	enabled: boolean,
	map: SignalMap?,
	tripped: boolean,
	ttlSeconds: number,
}

function module.new(options: Options): State
	return {
		enabled = options.enabled == true,
		map = options.map,
		ttlSeconds = options.ttlSeconds or QUEUE_TTL_SECONDS,
		tripped = false,
	}
end

function module.isEnabled(state: State): boolean
	return state.enabled
end

function module.observe(state: State, success: boolean)
	if not state.enabled or success or state.tripped then
		return
	end

	state.tripped = true

	const map = state.map
	if map == nil then
		return
	end

	-- `tripped` stops this task; a lost signal only lets the others run on.
	pcall(function()
		map:SetAsync(SIGNAL_KEY, { bailed = true }, state.ttlSeconds)
	end)
end

function module.shouldStop(state: State): boolean
	if not state.enabled then
		return false
	end

	if state.tripped then
		return true
	end

	const map = state.map
	if map == nil then
		return false
	end

	const ok, signal = pcall(function()
		return map:GetAsync(SIGNAL_KEY)
	end)

	if ok and signal ~= nil then
		state.tripped = true
	end

	return state.tripped
end

return module
