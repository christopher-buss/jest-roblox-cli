-- Compiled with @isentinel/roblox-ts v4.0.12
local function ignored(value, fallback)
	-- cov ignore next
	local skipped = if value > 0 then 1 else 2
	-- cov ignore else
	if value > 1 then
		return skipped
	else
		return fallback()
	end
end
return {
	ignored = ignored,
}
