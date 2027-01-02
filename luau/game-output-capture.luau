--!strict
const HttpService = game:GetService("HttpService")
const LogService = game:GetService("LogService")

const InterceptWriteable = require("./intercept-writeable")
const Protocol = require("./protocol")

type CapturedMessage = InterceptWriteable.CapturedMessage

const MESSAGE_OUTPUT = Enum.MessageType.MessageOutput.Value
const MESSAGE_WARNING = Enum.MessageType.MessageWarning.Value
const FLUSH_PREFIX = Protocol.gameOutput.flushPrefix
const FLUSH_TIMEOUT_SECONDS = 0.5

const module = {}

const openBuffers: { { CapturedMessage } } = {}

local pendingEcho: string? = nil

-- The stop function may yield while draining deferred output. Call it once.
function module.start(progressPrefix: string?): () -> string?
	const logMessages: { CapturedMessage } = {}
	table.insert(openBuffers, logMessages)

	const function closeBuffer()
		const index = table.find(openBuffers, logMessages)
		if index ~= nil then
			table.remove(openBuffers, index)
		end
	end

	local marker: string? = nil
	local markerReceived = false
	local resumeOnMarker: (() -> ())? = nil

	const connection = LogService.MessageOut:Connect(
		function(message: string, messageType: Enum.MessageType)
			if markerReceived then
				return
			end

			if string.sub(message, 1, #FLUSH_PREFIX) == FLUSH_PREFIX then
				if message == marker then
					markerReceived = true
					closeBuffer()
					if resumeOnMarker then
						resumeOnMarker()
					end
				end

				return
			end

			if progressPrefix and string.sub(message, 1, #progressPrefix) == progressPrefix then
				return
			end

			if message == pendingEcho then
				pendingEcho = nil
				return
			end

			table.insert(logMessages, {
				message = message,
				messageType = messageType.Value,
				timestamp = os.clock(),
			})
		end
	)

	return function(): string?
		marker = FLUSH_PREFIX .. HttpService:GenerateGUID(false)
		print(marker)
		if not markerReceived then
			const thread = coroutine.running()
			const deadline = task.delay(FLUSH_TIMEOUT_SECONDS, function()
				resumeOnMarker = nil
				task.spawn(thread)
			end)
			resumeOnMarker = function()
				resumeOnMarker = nil
				task.cancel(deadline)
				task.defer(thread)
			end

			coroutine.yield()
		end

		connection:Disconnect()

		if not markerReceived then
			closeBuffer()
			table.insert(logMessages, {
				message = "Timed out draining Roblox logs. Game output may be incomplete.",
				messageType = MESSAGE_WARNING,
				timestamp = os.clock(),
			})
		end

		if #logMessages == 0 then
			return nil
		end

		const encodeOk, encoded = pcall(function()
			return HttpService:JSONEncode(logMessages)
		end)
		return if encodeOk then encoded :: string else nil
	end
end

function module.note(message: string)
	const timestamp = os.clock()
	for _, messages in openBuffers do
		table.insert(messages, {
			message = message,
			messageType = MESSAGE_OUTPUT,
			timestamp = timestamp,
		})
	end

	-- Armed only when filed: with no capture open, no listener clears it.
	if #openBuffers > 0 then
		pendingEcho = message
	end

	print(message)
end

return module
