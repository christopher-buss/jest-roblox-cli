-- Compiled with @isentinel/roblox-ts v4.0.12
local function declared(a)
	local _condition = a
	if _condition == nil then
		_condition = make("x")
	end
	local x = _condition
	return x
end
local function argument(a)
	local _condition = a
	if _condition == nil then
		_condition = make("arg")
	end
	print(_condition, make("after"))
end
local function conditionLogical(a, b)
	local _condition = a
	if _condition ~= 0 and _condition == _condition and _condition ~= "" and _condition then
		_condition = b
	end
	if _condition ~= 0 and _condition == _condition and _condition ~= "" and _condition then
		return 1
	end
	return 0
end
local function booleans(a, b)
	return a and flag() and b
end
local function chainAnd(a, b, c)
	local _condition = a
	if _condition ~= 0 and _condition == _condition and _condition ~= "" and _condition then
		_condition = b
		if _condition ~= 0 and _condition == _condition and _condition ~= "" and _condition then
			_condition = c
		end
	end
	return _condition
end
local function mixed(a, b, c)
	local _condition = a
	if _condition ~= 0 and _condition == _condition and _condition ~= "" and _condition then
		_condition = b
	end
	local _condition_1 = _condition
	if not (_condition_1 ~= 0 and _condition_1 == _condition_1 and _condition_1 ~= "" and _condition_1) then
		_condition_1 = c
	end
	return _condition_1
end
local function statementCall(holder)
	local _result = holder
	if _result ~= nil then
		_result:method(make("argument"))
	end
end
local function nestedTernary(a, b)
	return if a then make("a") elseif b then make("b") else make("c")
end
local function liftedTernary(a, value)
	local _result
	if a then
		local _result_1 = value
		if _result_1 ~= nil then
			_result_1 = _result_1.inner
		end
		_result = _result_1
	else
		_result = make("else")
	end
	return _result
end
local function fallthrough(value)
	repeat
		local _fallthrough = false
		if value == "a" then
			make("a")
			_fallthrough = true
		end
		if _fallthrough or value == "b" then
			make("b")
			break
		end
		if value == "c" then
			make("c")
		end
		make("default")
	until true
end
local function noDefault(value)
	local _exp = value.kind
	repeat
		if _exp == "a" then
			return 1
		end
		if _exp == "b" then
			return 2
		end
	until true
	return 0
end
local function patterns(_param, _param_1)
	local first = _param.first
	if first == nil then
		first = make("first")
	end
	local second = _param_1[1]
	if second == nil then
		second = make("second")
	end
	return { first, second }
end
local function elseIfLifted(a, b)
	if a == 1 then
		return 1
	else
		local _result = b
		if _result ~= nil then
			_result = _result.inner
		end
		if _result ~= 0 and _result == _result and _result ~= "" and _result then
			return 2
		else
			return 3
		end
	end
end
local function forLoop(n)
	local total = 0
	do
		local i = 0
		local _shouldIncrement = false
		while true do
			if _shouldIncrement then
				i += 1
			else
				_shouldIncrement = true
			end
			if not (i < n and flag()) then
				break
			end
			total += i
		end
	end
	return total
end
local function arrow(items)
	-- ▼ ReadonlyArray.map ▼
	local _newValue = table.create(#items)
	local _callback = function(item)
		local _condition = item.value
		if _condition == nil then
			_condition = 0
		end
		return _condition
	end
	for _k, _v in items do
		_newValue[_k] = _callback(_v, _k - 1, items)
	end
	-- ▲ ReadonlyArray.map ▲
	return _newValue
end
return {
	declared = declared,
	argument = argument,
	conditionLogical = conditionLogical,
	booleans = booleans,
	chainAnd = chainAnd,
	mixed = mixed,
	statementCall = statementCall,
	nestedTernary = nestedTernary,
	liftedTernary = liftedTernary,
	fallthrough = fallthrough,
	noDefault = noDefault,
	patterns = patterns,
	elseIfLifted = elseIfLifted,
	forLoop = forLoop,
	arrow = arrow,
}
