--!strict
type function Same(actual, expected)
	type Pack = { head: { type }?, tail: type? }
	const assumed: { { type } } = {}

	const function isAssumed(a: type, b: type): boolean
		for _, pair in assumed do
			if pair[1] == a and pair[2] == b then
				return true
			end
		end

		return false
	end

	const function members(x: type, out: { type }): { type }
		if x.tag == "union" then
			for _, c in x:components() do
				members(c, out)
			end
		elseif x.tag == "boolean" then
			table.insert(out, types.singleton(true))
			table.insert(out, types.singleton(false))
		else
			table.insert(out, x)
		end

		return out
	end

	local eq: (type, type) -> boolean

	const function sameSet(as: { type }, bs: { type }): boolean
		for _, a in as do
			local found = false
			for _, b in bs do
				if eq(a, b) then
					found = true
					break
				end
			end

			if not found then
				return false
			end
		end

		for _, b in bs do
			local found = false
			for _, a in as do
				if eq(a, b) then
					found = true
					break
				end
			end

			if not found then
				return false
			end
		end

		return true
	end

	const function optEq(a: type?, b: type?): boolean
		if a == nil or b == nil then
			return a == nil and b == nil
		end

		-- Ungrouped helper returns trigger ...never on Luau 0.750 (https://github.com/luau-lang/luau/issues/3194).
		return (eq(a, b))
	end

	const function listEq(as: { type }?, bs: { type }?): boolean
		const la, lb = as or {}, bs or {}
		if #la ~= #lb then
			return false
		end

		for i = 1, #la do
			if not eq(la[i], lb[i]) then
				return false
			end
		end

		return true
	end

	const function packEq(a: Pack, b: Pack): boolean
		return listEq(a.head, b.head) and optEq(a.tail, b.tail)
	end

	const function withoutAnyTail(pack: Pack): Pack
		if pack.tail ~= nil and pack.tail.tag == "any" then
			return { head = pack.head }
		end

		return pack
	end

	const function tableEq(a: type, b: type): boolean
		local count = 0
		for key, pa in a:properties() do
			count += 1
			const pb = b:readproperty(key) ~= nil or b:writeproperty(key) ~= nil
			if not pb then
				return false
			end

			if
				not optEq(pa.read, b:readproperty(key)) or not optEq(pa.write, b:writeproperty(key))
			then
				return false
			end
		end

		for _ in b:properties() do
			count -= 1
		end

		if count ~= 0 then
			return false
		end

		const ia, ib = a:indexer(), b:indexer()
		if ia == nil or ib == nil then
			if ia ~= nil or ib ~= nil then
				return false
			end
		elseif
			not (
				eq(ia.index, ib.index)
				and optEq(ia.readresult, ib.readresult)
				and optEq(ia.writeresult, ib.writeresult)
			)
		then
			return false
		end

		return (optEq(a:metatable(), b:metatable()))
	end

	const function functionEq(a: type, b: type): boolean
		const ga, gb = a:generics(), b:generics()
		if #ga ~= #gb then
			return false
		end

		for i = 1, #ga do
			table.insert(assumed, { ga[i], gb[i] })
		end

		return packEq(withoutAnyTail(a:parameters()), withoutAnyTail(b:parameters()))
			and packEq(a:returns(), b:returns())
	end

	eq = function(a: type, b: type): boolean
		if isAssumed(a, b) then
			return true
		end

		if a.tag == "union" or b.tag == "union" then
			return (sameSet(members(a, {}), members(b, {})))
		end

		if a.tag ~= b.tag then
			return false
		end

		if a.tag == "singleton" then
			return a:value() == b:value()
		end

		if a.tag == "intersection" then
			return (sameSet(a:components(), b:components()))
		end

		if a.tag == "negation" then
			return (eq(a:inner(), b:inner()))
		end

		if a.tag == "table" or a.tag == "function" then
			const depth = #assumed
			table.insert(assumed, { a, b })
			const same = if a.tag == "table" then tableEq(a, b) else functionEq(a, b)
			for i = #assumed, depth + 1, -1 do
				assumed[i] = nil
			end

			return same
		end

		if a.tag == "generic" or a.tag == "class" or a.tag == "extern" then
			return a == b
		end

		return true
	end

	return types.singleton(eq(actual, expected))
end

export type function Eq(actual, expected)
	if Same(actual, expected):value() then
		return types.singleton(nil)
	end

	error(`Expected: {tostring(expected)}\nReceived: {tostring(actual)}`)
end

export type function NotEq(actual, expected)
	if not Same(actual, expected):value() then
		return types.singleton(nil)
	end

	error(`Expected a type other than: {tostring(expected)}`)
end

export type NeverMatchers<T> = {
	toEqualType: <U>(self: NeverMatchers<T>, NotEq<T, U>?) -> (),
	toEqualTypeOf: <U>(self: NeverMatchers<T>, U, NotEq<T, U>?) -> (),
}

export type Matchers<T> = {
	read _subject: T,
	never: NeverMatchers<T>,
	toEqualType: <U>(self: Matchers<T>, Eq<T, U>?) -> (),
	toEqualTypeOf: <U>(self: Matchers<T>, U, Eq<T, U>?) -> (),
	toExtend: <U>(self: { read _subject: U }) -> (),
}

const function expectTypeOf<T>(_value: T): Matchers<T>
	return (nil :: unknown) :: Matchers<T>
end

const function expectType<T>(): Matchers<T>
	return (nil :: unknown) :: Matchers<T>
end

const function describe(_name: string, _body: () -> ()) end

const function it(_name: string, _body: () -> ()) end

return { describe = describe, it = it, expectTypeOf = expectTypeOf, expectType = expectType }
