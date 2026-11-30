--!nocheck

local VmParallel = __MODULE__

local function fail(message: string)
	error(message, 0)
end

local function check(condition: boolean, message: string)
	if not condition then
		fail(message)
	end
end

local function checkList(actual: { number }, expected: { number }, message: string)
	check(#actual == #expected, message .. " (length " .. #actual .. ")")
	for index, value in expected do
		check(actual[index] == value, message .. " (index " .. index .. ")")
	end
end

local function encode(value: any): string
	return "err=" .. tostring(value.err) .. ";success=" .. tostring(value.success)
end

local function entry(jestOutput: string): any
	return { bannerOutput = "[]", elapsedMs = 1, jestOutput = jestOutput }
end

local function testRoundRobinSplit()
	local slices = VmParallel.planSlices({ configCount = 5, hostCount = 2 })

	check(#slices == 2, "T1: one slice per host")
	checkList(slices[1], { 1, 3, 5 }, "T1: host 1 takes the odd configs")
	checkList(slices[2], { 2, 4 }, "T1: host 2 takes the even configs")
end

local function testMoreHostsThanConfigs()
	local slices = VmParallel.planSlices({ configCount = 2, hostCount = 4 })

	check(#slices == 2, "T2: only the usable hosts get a slice")
	checkList(slices[1], { 1 }, "T2: first host takes one config")
	checkList(slices[2], { 2 }, "T2: second host takes one config")
end

local function testSingleHost()
	local slices = VmParallel.planSlices({ configCount = 3, hostCount = 1 })

	check(#slices == 1, "T3: one slice")
	checkList(slices[1], { 1, 2, 3 }, "T3: the one host takes every config")
end

local function testRequestOrder()
	local ordered = VmParallel.finalizeEntries({
		configCount = 3,
		encode = encode,
		received = { [3] = entry("third"), [1] = entry("first"), [2] = entry("second") },
	})

	check(#ordered == 3, "T4: one entry per config")
	check(ordered[1].jestOutput == "first", "T4: first config first")
	check(ordered[2].jestOutput == "second", "T4: second config second")
	check(ordered[3].jestOutput == "third", "T4: third config third")
end

local function testMissingEntriesBecomeFailures()
	local ordered = VmParallel.finalizeEntries({
		configCount = 2,
		encode = encode,
		missingError = "host 1 stopped answering",
		received = { [2] = entry("second") },
	})

	check(
		ordered[1].jestOutput == "err=host 1 stopped answering;success=false",
		"T5: the gap carries the reason"
	)
	check(ordered[1].bannerOutput == "[]", "T5: the gap has no banner output")
	check(ordered[1].elapsedMs == 0, "T5: the gap took no measurable time")
	check(ordered[2].jestOutput == "second", "T5: the answered config is untouched")
end

local function testMissingEntryDefaultReason()
	local ordered = VmParallel.finalizeEntries({ configCount = 1, encode = encode, received = {} })

	check(
		string.find(ordered[1].jestOutput, "returned no result", 1, true) ~= nil,
		"T6: the default reason names the missing result"
	)
end

local function testHostDeadlineFitsTheRunBudget()
	local seconds = VmParallel.resolveHostDeadlineSeconds(300000)

	check(seconds < 300, "T12: the host deadline lands inside the run budget")
	check(seconds >= 200, "T12: it still spends most of the budget running tests")
end

local function testHostDeadlineFloorsAtAUsableWait()
	local seconds = VmParallel.resolveHostDeadlineSeconds(1000)

	check(seconds >= 30, "T13: a tiny budget still gets a usable wait")
end

local function testHostDeadlineWithoutABudget()
	local seconds = VmParallel.resolveHostDeadlineSeconds(nil)

	check(seconds == VmParallel.resolveHostDeadlineSeconds(300000), "T14: default budget is 300s")
end

local function testNestedMountsShareAHost()
	local slices = VmParallel.planSlices({
		configCount = 2,
		hostCount = 2,
		mounts = { { "ReplicatedStorage" }, { "ReplicatedStorage/Foo" } },
	})

	check(#slices == 1, "T8: the nesting pair collapses to one slice")
	checkList(slices[1], { 1, 2 }, "T8: both configs land on the same host")
end

local function testIdenticalMountsShareAHost()
	local slices = VmParallel.planSlices({
		configCount = 2,
		hostCount = 2,
		mounts = { { "ServerScriptService/Pkg" }, { "ServerScriptService/Pkg" } },
	})

	check(#slices == 1, "T9: identical mounts collapse to one slice")
	checkList(slices[1], { 1, 2 }, "T9: both configs land on the same host")
end

local function testSiblingMountsDoNotShareAHost()
	local slices = VmParallel.planSlices({
		configCount = 2,
		hostCount = 2,
		mounts = { { "ReplicatedStorage/Foo" }, { "ReplicatedStorage/Foobar" } },
	})

	check(#slices == 2, "T10: sibling mounts still split across hosts")
	checkList(slices[1], { 1 }, "T10: first host takes the first config")
	checkList(slices[2], { 2 }, "T10: second host takes the second config")
end

local function testGroupingLeavesNoHostIdle()
	local slices = VmParallel.planSlices({
		configCount = 3,
		hostCount = 2,
		mounts = {
			{ "ReplicatedStorage" },
			{ "ServerScriptService/Pkg" },
			{ "ReplicatedStorage/Foo" },
		},
	})

	check(#slices == 2, "T11: both hosts get work")
	checkList(slices[1], { 1, 3 }, "T11: the nesting pair shares a host")
	checkList(slices[2], { 2 }, "T11: the independent config runs alongside")
end

local function testFailureEntry()
	local built = VmParallel.failureEntry({ encode = encode, message = "host threw" })

	check(
		built.jestOutput == "err=host threw;success=false",
		"T7: the message travels as a failure"
	)
	check(built.gameOutput == nil, "T7: no per-project game output under parallel")
end

local function testWorkspaceErrorEntry()
	local built = VmParallel.workspaceErrorEntry(
		{ config = { runnerJobIndex = 4 }, pkg = "a", project = "client" },
		{ encode = encode, message = "host threw" }
	)

	check(built.pkg == "a" and built.project == "client", "T15: the entry keeps its identity")
	check(built.jobIndex == 4, "T15: the entry keeps its job index")
	check(
		built.jestOutput == "err=host threw;success=false",
		"T15: the message travels as a failure"
	)
end

testNestedMountsShareAHost()
testIdenticalMountsShareAHost()
testSiblingMountsDoNotShareAHost()
testGroupingLeavesNoHostIdle()
testRoundRobinSplit()
testMoreHostsThanConfigs()
testSingleHost()
testRequestOrder()
testMissingEntriesBecomeFailures()
testMissingEntryDefaultReason()
testFailureEntry()
testWorkspaceErrorEntry()
testHostDeadlineFitsTheRunBudget()
testHostDeadlineFloorsAtAUsableWait()
testHostDeadlineWithoutABudget()

print("ALL OK")
