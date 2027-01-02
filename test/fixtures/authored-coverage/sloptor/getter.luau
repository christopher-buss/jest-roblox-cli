-- Compiled with sloptor v3.0.1
local function andAssign(holder, key, right)
	local _condition = holder[key]
	if _condition ~= 0 and _condition == _condition and _condition ~= "" and _condition then
		_condition = right()
		holder[key] = _condition
	end
end
local function orAssign(holder, key, right)
	local _condition = holder[key]
	if not (_condition ~= 0 and _condition == _condition and _condition ~= "" and _condition) then
		_condition = right()
		holder[key] = _condition
	end
end
return {
	andAssign = andAssign,
	orAssign = orAssign,
}
