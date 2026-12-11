--!strict
const module = {}

export type CapturedMessage = { message: string, messageType: number, timestamp: number }

export type Writeable = { _writeFn: ((data: string) -> ())? }

function module.intercept(
	writeable: Writeable,
	buffer: { CapturedMessage },
	messageType: number
): () -> ()
	const original = writeable._writeFn
	if typeof(original) ~= "function" then
		return function() end
	end

	writeable._writeFn = function(data: string)
		table.insert(buffer, {
			message = data,
			messageType = messageType,
			timestamp = os.clock(),
		})
		original(data)
	end

	return function()
		writeable._writeFn = original
	end
end

return module
