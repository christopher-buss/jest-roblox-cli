-- Compiled with sloptor v3.0.0-beta.5
local function chain(value)
	if value > 2 then
		return "big"
	elseif value > 1 then
	else
		return "small"
	end
	return "middle"
end
local function open(value, check)
	if value > 0 then
		return 1
	elseif check() then
		return 2
	end
	return 0
end
local function pick(flag, left, right)
	return if flag then left() else right()
end
local function both(left, right)
	local _condition = left()
	if _condition ~= 0 and _condition == _condition and _condition ~= "" and _condition then
		_condition = right()
	end
	return _condition
end
local function either(left, right)
	local _condition = left()
	if not (_condition ~= 0 and _condition == _condition and _condition ~= "" and _condition) then
		_condition = right()
	end
	return _condition
end
local function coalesce(left, middle, right)
	local _condition = left()
	if _condition == nil then
		_condition = middle()
		if _condition == nil then
			_condition = right()
		end
	end
	return _condition
end
local function property(holder)
	local _result = holder
	if _result ~= nil then
		_result = _result.inner
		if _result ~= nil then
			_result = _result.value
		end
	end
	return _result
end
local function index(list, at)
	local _result = list
	if _result ~= nil then
		_result = _result[at + 1]
	end
	return _result
end
local function call(holder, argument)
	local _result = holder
	if _result ~= nil then
		_result = _result.method
		if _result ~= nil then
			_result = _result(argument())
		end
	end
	return _result
end
local function assign(start, fallback)
	local value = start
	local _condition = value
	if not (value ~= 0 and value == value and value ~= "" and value) then
		_condition = fallback()
	end
	value = _condition
	local other = start
	local _condition_1 = other
	if other ~= 0 and other == other and other ~= "" and other then
		_condition_1 = fallback()
	end
	other = _condition_1
	local last = start
	if last == nil then
		last = fallback()
	end
	return { value, other, last }
end
local function assignField(holder, fallback)
	if holder.field == nil then
		holder.field = fallback()
	end
	return holder.field
end
local function parameter(value, other)
	if value == nil then
		value = 7
	end
	if other == nil then
		other = value
	end
	return { value, other }
end
local function destructure(input, make)
	local _binding = input
	local first = _binding.first
	if first == nil then
		first = make("first")
	end
	local second = _binding.second
	if second == nil then
		second = make("second")
	end
	return { first, second }
end
local function stacked(value, shared, other)
	repeat
		local _fallthrough = false
		if value == "a" then
			_fallthrough = true
		end
		if _fallthrough or value == "b" then
			shared()
			break
		end
		if value == "c" then
		end
		other()
	until true
end
local function computed(value, label)
	local _exp = value
	repeat
		if _exp == "a" then
			return 1
		end
		local _caseValue = label()
		if _exp == _caseValue then
			return 2
		end
	until true
	return 0
end
local function loop(items)
	local sum = 0
	for _, item in items do
		if item > 0 then
			sum += item
		end
	end
	while sum > 10 do
		sum -= 10
	end
	return sum
end
return {
	chain = chain,
	open = open,
	pick = pick,
	both = both,
	either = either,
	coalesce = coalesce,
	property = property,
	index = index,
	call = call,
	assign = assign,
	assignField = assignField,
	parameter = parameter,
	destructure = destructure,
	stacked = stacked,
	computed = computed,
	loop = loop,
}
