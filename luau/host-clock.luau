--!strict
return function(value: unknown): (() -> number)?
	return if typeof(value) == "function" then value :: () -> number else nil
end
