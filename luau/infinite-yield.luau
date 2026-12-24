--!strict
const LogService = game:GetService("LogService")

const Protocol = require("./protocol")

const WARNING_NEEDLE = "Infinite yield possible"
const ABORT_PREFIX = "Infinite yield detected, aborting tests: "
const MESSAGE_WARNING = Enum.MessageType.MessageWarning

const function withNote(message: string, note: (() -> string)?): string
	if note == nil then
		return message
	end

	const ok, text = pcall(note)
	if not ok or type(text) ~= "string" or text == "" then
		return message
	end

	return `{message}. {text}`
end

const module = {}

export type Options = {
	abandonNote: (() -> string)?,
	hostElapsedSeconds: (() -> number)?,
	onAbandon: (() -> ())?,
	timeoutMs: number?,
}

function module.guard(fn: () -> unknown, options: Options?): (boolean, unknown, string?)
	const settings: Options = options or {}
	local finished = false
	local ok = false
	local value: unknown = nil
	local warning: string? = nil
	local waiting: thread? = nil
	local expiredSeconds: number? = nil

	const function wake()
		const parked = waiting
		waiting = nil
		if parked ~= nil then
			task.spawn(parked)
		end
	end

	-- Connect before `fn` starts; disconnect before returning.
	const connection = LogService.MessageOut:Connect(
		function(message: string, messageType: Enum.MessageType)
			if
				messageType == MESSAGE_WARNING
				and warning == nil
				and string.find(message, WARNING_NEEDLE, 1, true) ~= nil
			then
				warning = message
				wake()
			end
		end
	)

	-- Arm before the worker: `task.spawn` runs `fn` to its first yield.
	const budgetMs = settings.timeoutMs
	const budgetSeconds = if budgetMs ~= nil then budgetMs / 1000 else nil
	const hostElapsedSeconds = settings.hostElapsedSeconds
	local deadline: thread? = nil
	if budgetSeconds ~= nil and budgetSeconds > 0 then
		const function expire()
			expiredSeconds = budgetSeconds
			wake()
		end

		if hostElapsedSeconds == nil then
			deadline = task.delay(budgetSeconds, expire)
		else
			const function readDeadline(): boolean?
				const readOk, elapsed = pcall(hostElapsedSeconds)
				return if readOk then elapsed >= budgetSeconds else nil
			end

			const expired = readDeadline()
			if expired then
				expire()
			elseif expired == false then
				deadline = task.delay(0, function()
					while true do
						const expiredNow = readDeadline()
						if expiredNow == nil then
							deadline = nil
							return
						end

						if expiredNow then
							expire()
							return
						end

						task.wait()
					end
				end)
			end
		end
	end

	const worker = if expiredSeconds == nil
		then task.spawn(function()
			ok, value = pcall(fn)
			finished = true
			wake()
		end)
		else nil

	if not finished and warning == nil and expiredSeconds == nil then
		waiting = coroutine.running()
		coroutine.yield()
	end

	connection:Disconnect()

	-- Disarm only if unfired: a fired deadline is the thread running here.
	if deadline ~= nil and expiredSeconds == nil then
		task.cancel(deadline)
	end

	if not finished then
		-- `onAbandon` must run: closing `worker` alone leaves the executor
		-- parked in `WaitForChild`, where it can finish over the next package.
		const onAbandon = settings.onAbandon
		if onAbandon ~= nil then
			-- A failed abandon must not replace the timeout report.
			pcall(onAbandon)
		end

		if worker ~= nil then
			coroutine.close(worker)
		end

		const note = settings.abandonNote
		if expiredSeconds ~= nil then
			return false,
				withNote(string.format(Protocol.timeoutFormat, expiredSeconds), note),
				Protocol.errorCodes.Timeout
		end

		return false,
			withNote(ABORT_PREFIX .. tostring(warning), note),
			Protocol.errorCodes.InfiniteYield
	end

	return ok, value, nil
end

return module
