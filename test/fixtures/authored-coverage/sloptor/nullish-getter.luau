-- Compiled with sloptor v3.0.0-beta.5
local function nullishAssign(holder, key, right)
	if holder[key] == nil then
		holder[key] = right()
	end
end
return {
	nullishAssign = nullishAssign,
}
