-- Compiled with sloptor v3.0.1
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
	if _condition ~= 0 and _condition == _condition and _condition ~= "" and _condition then
		_condition = fallback()
		holder[key] = _condition
	end
	local _condition_1 = holder[key]
	if not (_condition_1 ~= 0 and _condition_1 == _condition_1 and _condition_1 ~= "" and _condition_1) then
		_condition_1 = fallback()
		holder[key] = _condition_1
	end
	return holder[key]
end
local function memberAssign(holder)
	local _condition = holder.field
	if _condition ~= 0 and _condition == _condition and _condition ~= "" and _condition then
		_condition = make("and")
		holder.field = _condition
	end
	local _condition_1 = holder.field
	if not (_condition_1 ~= 0 and _condition_1 == _condition_1 and _condition_1 ~= "" and _condition_1) then
		_condition_1 = make("or")
		holder.field = _condition_1
	end
end
return {
	middle = middle,
	indexed = indexed,
	memberAssign = memberAssign,
}
