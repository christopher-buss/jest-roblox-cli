--!nonstrict
-- The spec fills the placeholder globals before the script runs.

const PhaseTiming = __MODULE__

const function fail(message: string)
	error(message, 0)
end

const function check(condition: boolean, message: string)
	if not condition then
		fail(message)
	end
end

const function count(t: { [string]: number }): number
	local total = 0
	for _ in t do
		total += 1
	end

	return total
end

const function testDisabledReturnsNil()
	const result = PhaseTiming.build(false, { { name = "findJest", seconds = 0.1 } })

	check(result == nil, "T1: disabled build returns nil")
end

const function testNilEnabledReturnsNil()
	const result = PhaseTiming.build(nil, { { name = "findJest", seconds = 0.1 } })

	check(result == nil, "T2: nil-enabled build returns nil")
end

const function testEnabledMapsPhases()
	const result = PhaseTiming.build(true, {
		{ name = "findJest", seconds = 0.1 },
		{ name = "jestRunCLI", seconds = 2.5 },
	})

	check(result ~= nil, "T3: enabled build returns a table")
	check(result.findJest == 0.1, "T3: findJest seconds passed through")
	check(result.jestRunCLI == 2.5, "T3: jestRunCLI seconds passed through")
	check(count(result) == 2, "T3: no extra keys added")
end

const function testEnabledEmptyPhases()
	const result = PhaseTiming.build(true, {})

	check(result ~= nil, "T4: enabled build with no phases is still a table")
	check(count(result) == 0, "T4: empty phases produce an empty table")
end

testDisabledReturnsNil()
testNilEnabledReturnsNil()
testEnabledMapsPhases()
testEnabledEmptyPhases()

print("ALL OK")
