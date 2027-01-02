-- Compiled with @isentinel/roblox-ts v4.0.12
local function guardThenInline(value, max)
	local _value = value
	local _condition = type(_value) == "number"
	if _condition then
		_condition = value >= 1 and value <= max
	end
	return _condition
end
local function inlineThenGuard(evidence, fetch)
	local _condition = fetch.id ~= "" and fetch.status == "Success"
	if _condition then
		local _fetched = evidence.fetched
		local _id = fetch.id
		_condition = not (table.find(_fetched, _id) ~= nil)
	end
	return _condition
end
local function orInlineThenGuard(evidence, fetch)
	local _condition = fetch.id == "" or fetch.status ~= "Success"
	if not _condition then
		local _fetched = evidence.fetched
		local _id = fetch.id
		_condition = table.find(_fetched, _id) ~= nil
	end
	return _condition
end
local function ifInlineThenGuard(evidence, fetch)
	local _condition = fetch.id ~= "" and fetch.status == "Success"
	if _condition then
		local _fetched = evidence.fetched
		local _id = fetch.id
		_condition = not (table.find(_fetched, _id) ~= nil)
	end
	if _condition then
		return 1
	end
	return 0
end
local function inlineGuardInline(evidence, fetch, max)
	local _condition = fetch.id ~= "" and fetch.status == "Success"
	if _condition then
		local _fetched = evidence.fetched
		local _id = fetch.id
		_condition = not (table.find(_fetched, _id) ~= nil)
		if _condition then
			local _max = max
			_condition = type(_max) == "number"
			if _condition then
				_condition = max >= 1 and max <= 10
			end
		end
	end
	return _condition
end
local function guardInlineGuard(evidence, fetch, value)
	local _value = value
	local _condition = type(_value) == "number"
	if _condition then
		_condition = value >= 1 and value <= 10
		if _condition then
			local _fetched = evidence.fetched
			local _id = fetch.id
			_condition = not (table.find(_fetched, _id) ~= nil)
		end
	end
	return _condition
end
local function nestedRight(value, max)
	local _value = value
	local _condition = type(_value) == "number"
	if _condition then
		_condition = (value >= 1 and value <= max)
	end
	return _condition
end
local function nestedFirst(evidence, fetch, a, b)
	local _condition = (a and b)
	if _condition then
		local _fetched = evidence.fetched
		local _id = fetch.id
		_condition = not (table.find(_fetched, _id) ~= nil)
	end
	return _condition
end
local identity
local function nestedCall(value, a, b)
	local _value = value
	local _condition = type(_value) == "number"
	if _condition then
		_condition = value >= 1 and identity(a and b)
	end
	return _condition
end
function identity(value)
	return value
end
local function ifGuardThenInline(value, max)
	local _value = value
	local _condition = type(_value) == "number"
	if _condition then
		_condition = value >= 1 and value <= max
	end
	if _condition then
		return 1
	end
	return 0
end
return {
	guardThenInline = guardThenInline,
	inlineThenGuard = inlineThenGuard,
	orInlineThenGuard = orInlineThenGuard,
	ifInlineThenGuard = ifInlineThenGuard,
	inlineGuardInline = inlineGuardInline,
	guardInlineGuard = guardInlineGuard,
	nestedRight = nestedRight,
	nestedFirst = nestedFirst,
	nestedCall = nestedCall,
	ifGuardThenInline = ifGuardThenInline,
}
