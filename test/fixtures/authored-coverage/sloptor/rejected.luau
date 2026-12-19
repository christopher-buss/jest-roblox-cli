-- Compiled with sloptor v3.0.0-beta.5
local function middle(value, label)
	local _exp = value
	repeat
		local _caseIndex = -1
		if _caseIndex == -1 then
			if _exp == "a" then
				_caseIndex = 0
			end
		end
		if _caseIndex == -1 then
			local _caseValue = label()
			if _exp == _caseValue then
				_caseIndex = 2
			end
		end
		if _caseIndex == -1 then
			_caseIndex = 1
		end
		if _caseIndex <= 0 then
			return 10
		end
		if _caseIndex <= 1 then
			return 30
		end
		if _caseIndex <= 2 then
			return 20
		end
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
