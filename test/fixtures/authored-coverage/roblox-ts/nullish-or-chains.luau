-- Compiled with @isentinel/roblox-ts v4.0.12
local DEFAULT_SETTINGS = {
	size = 1,
}
local function pair(settings)
	return settings or DEFAULT_SETTINGS
end
local function triple(scene, visuals, effects)
	return scene.failure or visuals.failure or effects.failure
end
local function ifTest(settings, fallback)
	if settings or fallback then
		return 1
	end
	return 0
end
local Holder
do
	Holder = setmetatable({}, {
		__tostring = function()
			return "Holder"
		end,
	})
	Holder.__index = Holder
	function Holder.new(...)
		local self = setmetatable({}, Holder)
		return self:constructor(...) or self
	end
	function Holder:constructor(fallback)
		self.fallback = fallback
	end
	function Holder:assign(scene)
		if self.failure == nil then
			self.failure = scene.failure or self.fallback.failure
		end
		return self.failure
	end
end
local function iterate(items)
	local total = 0
	for _, item in items or {} do
		total += item
	end
	return total
end
local function argument(settings)
	return tostring((settings or DEFAULT_SETTINGS).size)
end
local function guards(flag)
	local _condition = flag
	if _condition == nil then
		_condition = true
	end
	return _condition
end
local function mixed(first, second, third)
	local _condition = first
	if _condition == nil then
		_condition = second
		if _condition == nil then
			_condition = third
		end
	end
	return _condition
end
local function destructure(options)
	local _binding = options or {}
	local scale = _binding.scale
	if scale == nil then
		scale = 2
	end
	local size = _binding.size
	local _condition = size
	if _condition == nil then
		_condition = 0
	end
	return _condition + scale
end
local function destructureOr(options)
	local _binding = options or {}
	local scale = _binding.scale
	if scale == nil then
		scale = 3
	end
	return scale
end
return {
	pair = pair,
	triple = triple,
	ifTest = ifTest,
	iterate = iterate,
	argument = argument,
	guards = guards,
	mixed = mixed,
	destructure = destructure,
	destructureOr = destructureOr,
	Holder = Holder,
}
