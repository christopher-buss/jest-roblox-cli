--!strict
local fs = require("@std/fs")
local json = require("@std/json")
local process = require("@std/process")

local VALUE_SENTINEL = "__VALUE_SENTINEL__"
local FUNCTIONS_SENTINEL = "__FUNCTIONS_SENTINEL__"
local ERROR_SENTINEL = "__ERROR_SENTINEL__"

type KeyPath = { string | number }
type Unserializable = { functionInList: boolean?, path: KeyPath, type: string }
type Place = {
	belowList: boolean,
	functions: { KeyPath }?,
	keys: KeyPath,
	parentIsList: boolean,
}

local function toJson(
	value: unknown,
	place: Place,
	seen: { [any]: boolean }
): (any, Unserializable?)
	local valueType = type(value)
	if valueType == "string" or valueType == "boolean" then
		return value, nil
	end

	if valueType == "number" then
		local number = value :: number
		if number ~= number or number == math.huge or number == -math.huge then
			return nil, { path = place.keys, type = "a number that is not finite" }
		end

		return number, nil
	end

	if valueType == "function" and place.functions then
		if place.parentIsList or place.belowList then
			return nil, { functionInList = true, path = place.keys, type = "a function" }
		end

		table.insert(place.functions, table.clone(place.keys))
		return nil, nil
	end

	if valueType ~= "table" then
		return nil, { path = place.keys, type = `a {typeof(value)}` }
	end

	local tableValue = value :: { [any]: unknown }
	if seen[tableValue] then
		return nil, { path = place.keys, type = "a table that holds itself" }
	end

	seen[tableValue] = true
	local stringKeys = 0
	local numberKeys = 0
	for key in tableValue do
		local keyType = type(key)
		if keyType == "string" then
			stringKeys += 1
		elseif keyType == "number" then
			numberKeys += 1
		else
			return nil, { path = place.keys, type = `a table with a {keyType} key` }
		end
	end

	local result: { [any]: any }
	if stringKeys > 0 and numberKeys > 0 then
		return nil, { path = place.keys, type = "a table that mixes list and record entries" }
	elseif numberKeys == 0 then
		result = json.object({})
	elseif #tableValue == numberKeys then
		result = {}
	else
		return nil, { path = place.keys, type = "a list with gaps" }
	end

	local isList = numberKeys > 0
	for key, entry in tableValue do
		local keys = table.clone(place.keys)
		table.insert(keys, key :: string | number)
		local converted, problem = toJson(entry, {
			belowList = place.belowList or (isList and #place.keys > 0),
			functions = place.functions,
			keys = keys,
			parentIsList = isList,
		}, seen)
		if problem then
			return nil, problem
		end

		result[key] = converted
	end

	seen[tableValue] = nil
	return result, nil
end

local function fromJson(value: any): any
	if value == json.null then
		return nil
	end

	if type(value) ~= "table" then
		return value
	end

	local result = {}
	for key, entry in value do
		if type(key) == "string" or type(key) == "number" then
			result[key] = fromJson(entry)
		end
	end

	return result
end

local function report(payload: string)
	print("\n" .. payload)
end

local function reportError(failure: { [string]: any })
	report(ERROR_SENTINEL .. json.serialize(failure))
end

local function serializeFailure(problem: Unserializable): { [string]: any }
	local kind = if problem.functionInList then "list-function" else "serialize"
	return { kind = kind, path = problem.path, type = problem.type }
end

local function evaluate(config: any)
	local functions: { KeyPath } = {}
	local value, problem = toJson(config, {
		belowList = false,
		functions = functions,
		keys = {},
		parentIsList = false,
	}, {})
	if problem then
		reportError(serializeFailure(problem))
		return
	end

	if #functions > 0 then
		report(FUNCTIONS_SENTINEL .. json.serialize(functions))
	end

	report(VALUE_SENTINEL .. json.serialize(value))
end

local function callFunctions(config: any, callsFile: string)
	local calls = json.deserialize(fs.readFileToString(callsFile)) :: { any }
	local results = {}
	for _, call in calls do
		local keys = call.path :: KeyPath
		local holder = config
		for index = 1, #keys - 1 do
			holder = holder[keys[index]]
		end

		local ok, returned = pcall(holder[keys[#keys]], fromJson(call.below))
		if not ok then
			reportError({ kind = "call", path = keys, message = tostring(returned) })
			return
		end

		local value, problem = toJson(returned, {
			belowList = false,
			keys = keys,
			parentIsList = false,
		}, {})
		if problem then
			reportError(serializeFailure(problem))
			return
		end

		table.insert(results, json.object({ value = value }))
	end

	report(VALUE_SENTINEL .. json.serialize(results))
end

local ok, config = pcall(function()
	return require("@__CONFIG_DIRECTORY_ALIAS__/" .. process.args[2])
end)

if not ok then
	reportError({ kind = "evaluate", message = tostring(config) })
elseif type(config) == "function" then
	reportError({ kind = "root-function" })
elseif type(config) ~= "table" then
	reportError({ kind = "root", type = `a {typeof(config)}` })
elseif process.args[3] then
	callFunctions(config, process.args[3])
else
	evaluate(config)
end
