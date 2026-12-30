--!nonstrict
-- The spec fills the placeholder globals before the script runs.

const attribution = __MODULE__

const function fail(message: string)
	error(message, 0)
end

const function check(condition: boolean, message: string)
	if not condition then
		fail(message)
	end
end

const function contains(list: { number }, value: number): boolean
	for _, element in list do
		if element == value then
			return true
		end
	end

	return false
end

const function count(list: { number }): number
	local total = 0
	for _ in list do
		total += 1
	end

	return total
end

const function testSingleStatement()
	const before = attribution.snapshot({})
	const after = { ["out/a.luau"] = { s = { 1 } } }

	const delta = attribution.diff(before, after)

	check(delta["out/a.luau"] ~= nil, "S1: covering file present in delta")
	check(contains(delta["out/a.luau"].s, 1), "S1: statement 1 attributed")
end

const function testExcludesUnhitStatements()
	const before = attribution.snapshot({})
	const after = { ["out/a.luau"] = { s = { 1, 0, 2 } } }

	const delta = attribution.diff(before, after)

	check(count(delta["out/a.luau"].s) == 2, "S2: two statements attributed")
	check(contains(delta["out/a.luau"].s, 1), "S2: statement 1 attributed")
	check(contains(delta["out/a.luau"].s, 3), "S2: statement 3 attributed")
	check(not contains(delta["out/a.luau"].s, 2), "S2: unhit statement 2 excluded")
end

const function testCumulativeBaseline()
	const before = attribution.snapshot({ ["out/a.luau"] = { s = { 1, 5 } } })
	const after = { ["out/a.luau"] = { s = { 2, 5 } } }

	const delta = attribution.diff(before, after)

	check(count(delta["out/a.luau"].s) == 1, "S3: one statement attributed")
	check(contains(delta["out/a.luau"].s, 1), "S3: re-hit statement 1 attributed")
	check(not contains(delta["out/a.luau"].s, 2), "S3: steady statement 2 excluded")
end

const function testHitCounts()
	const before = attribution.snapshot({ ["out/a.luau"] = { s = { 1, 5, 0 } } })
	const after = { ["out/a.luau"] = { s = { 4, 5, 2 } } }

	const delta = attribution.diff(before, after)["out/a.luau"]

	check(#delta.hits == #delta.s, "S6: one hit count per attributed statement")
	for index, statementId in delta.s do
		const expected = if statementId == 1 then 3 else 2
		check(delta.hits[index] == expected, `S6: hits of statement {statementId}`)
	end
end

const function testEmptyDelta()
	const before = attribution.snapshot({ ["out/a.luau"] = { s = { 1 } } })
	const after = { ["out/a.luau"] = { s = { 1 } } }

	const delta = attribution.diff(before, after)

	check(next(delta) == nil, "S4: no file recorded when nothing new is covered")
end

const function testSnapshotIsolation()
	const live = { ["out/a.luau"] = { s = { 1 } } }
	const before = attribution.snapshot(live)

	live["out/a.luau"].s[1] = 9

	const delta = attribution.diff(before, live)

	check(contains(delta["out/a.luau"].s, 1), "S5: snapshot captured the pre-mutation count")
end

testSingleStatement()
testExcludesUnhitStatements()
testCumulativeBaseline()
testHitCounts()
testEmptyDelta()
testSnapshotIsolation()

print("ALL OK")
