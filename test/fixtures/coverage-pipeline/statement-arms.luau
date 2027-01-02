local module = {}

local sentinel = {}
module.sentinel = sentinel

local function check(n)
	if n == 3 then
		error(sentinel)
	end
	return n == 4
end

function module.classify(n)
	if n == 1 then
	elseif n == 2 then
		-- comment only
	elseif check(n) then
		return "four"
	end
end

function module.toggle(flag)
	if flag then
		-- comment only
	else
	end
end

function module.fail(n)
	if n > 0 then
		error(`failed {n}`)
	end
end

function module.guarded(n)
	-- cov ignore if
	if n == 1 then
		return "ignored"
	end
end

function module.sized(n)
	-- cov ignore else
	if n > 1 then
		return "big"
	elseif n > 0 then
		return "small"
	else
		return "none"
	end
end

return module
