-- Compiled with @isentinel/roblox-ts v4.0.12
local TS = require(game:GetService("ReplicatedStorage"):WaitForChild("rbxts_include"):WaitForChild("RuntimeLib"))
local function nullish(value, rhs)
	local _condition = value
	if _condition == nil then
		_condition = rhs()
	end
	return _condition
end
local function sameLine(first, value, rhs)
	first()
	local _condition = value
	if _condition == nil then
		_condition = rhs()
	end
	return _condition
end
local function declarators(f, g)
	local a = f()
	local _condition = g()
	if _condition == nil then
		_condition = 1
	end
	local b = _condition
	return a + b
end
local function afterThrow(fail)
	fail()
	return 1
end
local Fields
do
	Fields = setmetatable({}, {
		__tostring = function()
			return "Fields"
		end,
	})
	Fields.__index = Fields
	function Fields.new(...)
		local self = setmetatable({}, Fields)
		return self:constructor(...) or self
	end
	function Fields:constructor()
		self.first = Fields:make("first")
		local _condition = Fields:make("second")
		if _condition == nil then
			_condition = 0
		end
		self.second = _condition
	end
	function Fields:make(name)
		if name == Fields.failing then
			error(name)
		end
		return 1
	end
	Fields.failing = ""
end
local Explicit
do
	Explicit = setmetatable({}, {
		__tostring = function()
			return "Explicit"
		end,
	})
	Explicit.__index = Explicit
	function Explicit.new(...)
		local self = setmetatable({}, Explicit)
		return self:constructor(...) or self
	end
	function Explicit:constructor()
	end
end
local Synthetic
do
	Synthetic = setmetatable({}, {
		__tostring = function()
			return "Synthetic"
		end,
	})
	Synthetic.__index = Synthetic
	function Synthetic.new(...)
		local self = setmetatable({}, Synthetic)
		return self:constructor(...) or self
	end
	function Synthetic:constructor()
	end
end
local ExplicitAfterField
do
	ExplicitAfterField = setmetatable({}, {
		__tostring = function()
			return "ExplicitAfterField"
		end,
	})
	ExplicitAfterField.__index = ExplicitAfterField
	function ExplicitAfterField.new(...)
		local self = setmetatable({}, ExplicitAfterField)
		return self:constructor(...) or self
	end
	function ExplicitAfterField:constructor()
		self.value = Fields:make("explicit")
	end
end
local function guarded(pick)
	TS.try(function()
		local left = function()
			error("left")
		end
		if pick == "left" then
			left()
		end
	end, nil, function()
		local right = function() end
		if pick == "right" then
			right()
		end
	end)
end
local function total(items)
	local sum = 0
	for _, item in items do
		sum += item
	end
	return sum
end
return {
	nullish = nullish,
	sameLine = sameLine,
	declarators = declarators,
	afterThrow = afterThrow,
	guarded = guarded,
	total = total,
	Fields = Fields,
	Explicit = Explicit,
	Synthetic = Synthetic,
	ExplicitAfterField = ExplicitAfterField,
}
