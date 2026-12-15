--!strict
const HttpService = game:GetService("HttpService")
const LogService = game:GetService("LogService")

const InterceptWriteable = require("./intercept-writeable")

type CapturedMessage = InterceptWriteable.CapturedMessage

const MESSAGE_OUTPUT = Enum.MessageType.MessageOutput.Value

const module = {}

const openBuffers: { { CapturedMessage } } = {}

local pendingEcho: string? = nil

-- Call the stop function once, as late as possible: late warns arrive after
-- the run returns.
function module.start(progressPrefix: string?): () -> string?
	const logMessages: { CapturedMessage } = {}
	table.insert(openBuffers, logMessages)

	const connection = LogService.MessageOut:Connect(
		function(message: string, messageType: Enum.MessageType)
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
		connection:Disconnect()

		const index = table.find(openBuffers, logMessages)
		if index ~= nil then
			table.remove(openBuffers, index)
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
	for _, buffer in openBuffers do
		table.insert(buffer, {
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
