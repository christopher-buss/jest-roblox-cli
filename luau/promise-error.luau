--!strict
-- Mirrors @rbxts-js/roblox-shared/src/normalizePromiseError.lua.
const module = {}

type PromiseError = { error: unknown, parent: unknown }

const MAX_PROMISE_ERROR_DEPTH = 64

const PATH_LINE_PREFIX = "^[%w_%.@%-/]+:%d+:%s*"

const function stripPathLinePrefix(message: string): string
	if string.find(message, "\n", 1, true) ~= nil then
		return message
	end

	const stripped, replacements = string.gsub(message, PATH_LINE_PREFIX, "", 1)
	if replacements > 0 then
		return stripped
	end

	return message
end

function module.normalize(err: unknown): string
	if type(err) ~= "table" then
		return stripPathLinePrefix(tostring(err))
	end

	local current: PromiseError = err :: PromiseError
	for _ = 1, MAX_PROMISE_ERROR_DEPTH do
		const parent = current.parent
		if type(parent) ~= "table" then
			break
		end

		current = parent :: PromiseError
	end

	const message = current.error
	if type(message) == "string" then
		return stripPathLinePrefix(message)
	end

	return stripPathLinePrefix(tostring(err))
end

return module
