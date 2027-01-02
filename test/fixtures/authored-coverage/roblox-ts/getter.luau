-- Compiled with @isentinel/roblox-ts v4.0.12
local function andAssign(holder, key, right)
	local _condition = holder[key]
	local _value = holder[key]
	if _value ~= 0 and _value == _value and _value ~= "" and _value then
		_condition = right()
	end
	holder[key] = _condition
end
local function orAssign(holder, key, right)
	local _condition = holder[key]
	local _value = holder[key]
	if not (_value ~= 0 and _value == _value and _value ~= "" and _value) then
		_condition = right()
	end
	holder[key] = _condition
end
return {
	andAssign = andAssign,
	orAssign = orAssign,
}
