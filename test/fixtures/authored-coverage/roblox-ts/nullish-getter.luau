-- Compiled with @isentinel/roblox-ts v4.0.12
local function nullishAssign(holder, key, right)
	if holder[key] == nil then
		holder[key] = right()
	end
end
return {
	nullishAssign = nullishAssign,
}
