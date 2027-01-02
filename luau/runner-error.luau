--!strict
const module = {}

type Coded = { code: string, message: string }

const CODED = {
	__tostring = function(self: Coded): string
		return self.message
	end,
}

type CodedError = typeof(setmetatable({} :: Coded, CODED))

function module.raise(code: string, message: string): never
	error(setmetatable({ code = code, message = message }, CODED), 0)
end

function module.codeOf(err: unknown): string?
	if type(err) == "table" and getmetatable(err :: CodedError) == CODED then
		return (err :: Coded).code
	end

	return nil
end

return module
