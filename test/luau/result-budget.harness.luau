--!nonstrict
-- The spec fills the placeholder globals before the script runs.

const Budget = __MODULE__

const function fail(message: string)
	error(message, 0)
end

const function check(condition: boolean, message: string)
	if not condition then
		fail(message)
	end
end

const function testFirstItemAlwaysTaken()
	const tracker = Budget.new(1)

	check(not Budget.shouldStop(tracker), "T1: an empty worker never stops")
end

const function testKeepsTakingWhileItFits()
	const tracker = Budget.new(1000)
	Budget.add(tracker, 100)

	check(not Budget.shouldStop(tracker), "T2: 100 used, 100 projected, 1000 cap, keep going")
end

const function testProjectsFromLargestSeen()
	const tracker = Budget.new(1000)
	Budget.add(tracker, 600)
	Budget.add(tracker, 10)

	check(
		Budget.shouldStop(tracker),
		"T3: 610 used and a 600-byte entry seen must stop against a 1000 cap"
	)
end

const function testStopsBeforeOverflow()
	const tracker = Budget.new(1000)
	Budget.add(tracker, 400)
	check(not Budget.shouldStop(tracker), "T4: 400 + 400 fits under 1000")

	Budget.add(tracker, 400)
	check(Budget.shouldStop(tracker), "T4: 800 + 400 overflows 1000")
end

const function testMeasureCountsPayloadFields()
	const measured = Budget.measure({
		bannerOutput = "cd",
		gameOutput = "bcd",
		jestOutput = string.rep("a", 100),
		pkg = "x",
		project = "y",
	})

	check(measured >= 105, `T5: measure counts every payload field, got {tostring(measured)}`)
end

const function testMeasureToleratesMissingFields()
	const measured = Budget.measure({ jestOutput = string.rep("a", 50), pkg = "x", project = "y" })

	check(measured >= 50, "T6: measure handles absent optional fields")
end

const function testEmptyWorkerAcceptsAnyEntry()
	const tracker = Budget.new(100)

	check(Budget.fits(tracker, 5000), "T7: an empty worker fits an entry larger than its budget")
end

const function testMeasuredEntryOverBudgetDoesNotFit()
	const tracker = Budget.new(1000)
	Budget.add(tracker, 100)
	Budget.add(tracker, 100)

	check(not Budget.shouldStop(tracker), "T8: the projection lets the worker take one more")
	check(not Budget.fits(tracker, 900), "T8: the entry it took does not fit once measured")
end

const function testEntryFillingTheBudgetFits()
	const tracker = Budget.new(1000)
	Budget.add(tracker, 600)

	check(Budget.fits(tracker, 400), "T9: 600 used plus a 400-byte entry fits a 1000 cap")
	check(not Budget.fits(tracker, 401), "T9: one byte more does not")
end

testFirstItemAlwaysTaken()
testKeepsTakingWhileItFits()
testProjectsFromLargestSeen()
testStopsBeforeOverflow()
testMeasureCountsPayloadFields()
testMeasureToleratesMissingFields()
testEmptyWorkerAcceptsAnyEntry()
testMeasuredEntryOverBudgetDoesNotFit()
testEntryFillingTheBudgetFits()

print("ALL OK")
