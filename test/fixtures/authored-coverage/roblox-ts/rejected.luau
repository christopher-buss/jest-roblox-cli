-- Compiled with @isentinel/roblox-ts v4.0.12
local function middle(value, label)
	repeat
		if value == "a" then
			return 10
		end
		return 30
	until true
end
local function indexed(holder, key, fallback)
	local _condition = holder[key]
	local _value = holder[key]
	if _value ~= 0 and _value == _value and _value ~= "" and _value then
		_condition = fallback()
	end
	holder[key] = _condition
	local _condition_1 = holder[key]
	local _value_1 = holder[key]
	if not (_value_1 ~= 0 and _value_1 == _value_1 and _value_1 ~= "" and _value_1) then
		_condition_1 = fallback()
	end
	holder[key] = _condition_1
	return holder[key]
end
local function memberAssign(holder)
	local _condition = holder.field
	local _value = holder.field
	if _value ~= 0 and _value == _value and _value ~= "" and _value then
		_condition = make("and")
	end
	holder.field = _condition
	local _condition_1 = holder.field
	local _value_1 = holder.field
	if not (_value_1 ~= 0 and _value_1 == _value_1 and _value_1 ~= "" and _value_1) then
		_condition_1 = make("or")
	end
	holder.field = _condition_1
end
return {
	middle = middle,
	indexed = indexed,
	memberAssign = memberAssign,
}
