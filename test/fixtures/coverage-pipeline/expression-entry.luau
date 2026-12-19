local module = {}

local log = {}
module.log = log

local sentinel = {}
module.sentinel = sentinel

local function note(tag, value)
	table.insert(log, tag)
	return value
end

local function boom(tag)
	table.insert(log, tag)
	error(`boom {tag}`)
end

local function pair()
	return "first", "second"
end

function module.both(flag)
	return note("and-left", flag) and boom("and-right")
end

function module.either(flag)
	return note("or-left", flag) or boom("or-right")
end

function module.pick(flag)
	return if flag then boom("then") else note("else", nil)
end

function module.nested(a, b, c)
	return (note("a", a) and note("b", b)) or note("c", c)
end

function module.spread(flag)
	return flag or pair()
end

function module.identity()
	return note("identity", true) and error(sentinel)
end

function module.halt()
	error("halt")
	local after = 1
	return after
end

return module
