--!nonstrict
-- The spec fills the placeholder globals before the script runs.

const function fail(message: string)
	error(message, 0)
end

const function check(condition: boolean, message: string)
	if not condition then
		fail(message)
	end
end

const listeners = {}
const MessageOut = {}

function MessageOut:Connect(handler)
	const id = {}
	listeners[id] = handler
	return {
		Disconnect = function()
			listeners[id] = nil
		end,
	}
end

const function isWatching(): boolean
	return next(listeners) ~= nil
end

const OUTPUT = { Value = 0 }
const WARNING = { Value = 2 }

const Enum = { MessageType = { MessageOutput = OUTPUT, MessageWarning = WARNING } }

const function emit(message: string, messageType)
	for _, handler in listeners do
		handler(message, messageType)
	end
end

const LogService = { MessageOut = MessageOut }
const game = {
	GetService = function(_, name: string)
		check(name == "LogService", `unstubbed service: {name}`)
		return LogService
	end,
}

local armed = {}

const task = {
	spawn = function(target, ...)
		const thread = if type(target) == "thread" then target else coroutine.create(target)
		const ok, err = coroutine.resume(thread, ...)
		if not ok then
			fail(`task.spawn thread errored: {tostring(err)}`)
		end

		return thread
	end,
	delay = function(seconds: number, callback)
		const thread = coroutine.create(callback)
		table.insert(armed, { seconds = seconds, thread = thread })
		return thread
	end,
	cancel = function(target)
		for index, entry in armed do
			if entry.thread == target then
				table.remove(armed, index)
				coroutine.close(target)
				return
			end
		end

		fail("task.cancel: thread is not armed")
	end,
	wait = function()
		table.insert(armed, { thread = coroutine.running() })
		coroutine.yield()
	end,
}

const function elapse()
	const due = armed
	armed = {}
	for _, entry in due do
		const ok, err = coroutine.resume(entry.thread)
		if not ok then
			fail(`deadline thread errored: {tostring(err)}`)
		end
	end
end

const InfiniteYield = __MODULE__

const YIELD_WARNING = "Infinite yield possible on 'ReplicatedStorage.shared:WaitForChild(\"x\")'"
const ABORT_PREFIX = "Infinite yield detected, aborting tests: "
const TIMED_OUT_60S = "Timed out after 60s, aborting tests. Raise test.projectTimeout"

const function guardInThread(fn, options)
	const outcome = { done = false }
	const thread = coroutine.create(function()
		outcome.ok, outcome.value, outcome.abandon = InfiniteYield.guard(fn, options)
		outcome.done = true
	end)

	const ok, err = coroutine.resume(thread)
	check(ok, `guard thread errored: {tostring(err)}`)
	return outcome
end

local parkedThread: thread? = nil
const function parkForever()
	parkedThread = coroutine.running()
	coroutine.yield()
	fail("the parked thunk was resumed")
end

const function testReturnedValueIsPassedThrough()
	const outcome = guardInThread(function()
		return "value"
	end)

	check(outcome.done, "T1: a thunk that returns does not park its caller")
	check(outcome.ok == true, "T1: a thunk that returns reports success")
	check(outcome.value == "value", "T1: the thunk's value is passed through")
	check(not isWatching(), "T1: the watch is disconnected when the run ends")
end

const function testThrownErrorIsPassedThrough()
	const outcome = guardInThread(function()
		error("jest exploded", 0)
	end)

	check(outcome.ok == false, "T2: a thunk that throws reports failure")
	check(outcome.value == "jest exploded", "T2: the thunk's error is passed through")
	check(not isWatching(), "T2: the watch is disconnected on the error path")
end

const function testWarningWhileParkedAbortsTheRun()
	const outcome = guardInThread(parkForever)

	check(not outcome.done, "T3: a parked thunk parks its caller")
	check(isWatching(), "T3: the watch is still connected while parked")

	emit(YIELD_WARNING, WARNING)

	check(outcome.done, "T3: the warning wakes the parked caller")
	check(outcome.ok == false, "T3: an infinite yield is a failure")
	check(outcome.value == ABORT_PREFIX .. YIELD_WARNING, "T3: the abort names the yield")
	check(not isWatching(), "T3: the watch is disconnected after an abort")
	check(coroutine.status(parkedThread) == "dead", "T3: the abandoned thunk is closed")
end

const function testWarningBeforeParkAbortsTheRun()
	const outcome = guardInThread(function()
		emit(YIELD_WARNING, WARNING)
		parkForever()
	end)

	check(outcome.done, "T4: an early warning never parks the caller")
	check(outcome.ok == false, "T4: an early warning is still a failure")
	check(outcome.value == ABORT_PREFIX .. YIELD_WARNING, "T4: the abort names the yield")
end

const function testFirstWarningWins()
	const outcome = guardInThread(function()
		emit(YIELD_WARNING, WARNING)
		emit("Infinite yield possible on 'Other'", WARNING)
		parkForever()
	end)

	check(outcome.value == ABORT_PREFIX .. YIELD_WARNING, "T5: the first warning is the one named")
end

const function testUnrelatedMessagesAreIgnored()
	const outcome = guardInThread(function()
		emit("Something else entirely", WARNING)
		emit(YIELD_WARNING, OUTPUT)
		return "value"
	end)

	check(outcome.ok == true, "T6: unrelated messages leave the run alone")
	check(outcome.value == "value", "T6: the thunk's value survives them")
end

const function testFinishedRunKeepsItsResult()
	const outcome = guardInThread(function()
		emit(YIELD_WARNING, WARNING)
		return "value"
	end)

	check(outcome.ok == true, "T7: a run that finished reports its own outcome")
	check(outcome.value == "value", "T7: the thunk's value survives the warning")
end

const function testWarningBetweenRunsAbortsNothing()
	emit(YIELD_WARNING, WARNING)

	const outcome = guardInThread(function()
		return "second"
	end)

	check(outcome.ok == true, "T8: a warning between runs abandons no later run")
	check(outcome.value == "second", "T8: the later run keeps its own value")
end

const function testAbandonedThunkCannotWakeLater()
	const outcome = guardInThread(parkForever)
	check(not outcome.done, "T9: the thunk parks its caller")

	emit(YIELD_WARNING, WARNING)

	const resumeOk = coroutine.resume(parkedThread :: thread)

	check(not resumeOk, "T9: the closed thunk refuses to resume")
end

const function testAbandonRunsTheCallersCleanup()
	local cancelled = false
	const outcome = guardInThread(parkForever, {
		onAbandon = function()
			cancelled = true
		end,
	})

	check(not cancelled, "T10: nothing is cancelled while the run is only slow")

	emit(YIELD_WARNING, WARNING)

	check(cancelled, "T10: an abort runs the cleanup")
	check(outcome.ok == false, "T10: the abort is still reported")
end

const function testFinishedRunSkipsTheCleanup()
	local cancelled = false
	const returned = guardInThread(function()
		return "value"
	end, {
		onAbandon = function()
			cancelled = true
		end,
	})
	const threw = guardInThread(function()
		error("jest exploded", 0)
	end, {
		onAbandon = function()
			cancelled = true
		end,
	})

	check(returned.ok == true and threw.ok == false, "T11: both runs ended on their own")
	check(not cancelled, "T11: neither run cancels anything")
end

const function testThrowingCleanupKeepsTheVerdict()
	const outcome = guardInThread(parkForever, {
		onAbandon = function()
			error("cancel exploded", 0)
		end,
	})

	emit(YIELD_WARNING, WARNING)

	check(outcome.ok == false, "T12: the abort survives a throwing cleanup")
	check(outcome.value == ABORT_PREFIX .. YIELD_WARNING, "T12: it still names the yield")
end

const function testElapsedBudgetAbortsTheRun()
	local cancelled = false
	const outcome = guardInThread(parkForever, {
		onAbandon = function()
			cancelled = true
		end,
		timeoutMs = 60_000,
	})

	check(not outcome.done, "T13: a parked thunk parks its caller")
	check(not cancelled, "T13: nothing is cancelled while the run is within budget")

	elapse()

	check(outcome.done, "T13: the elapsed budget wakes the parked caller")
	check(outcome.ok == false, "T13: an elapsed budget is a failure")
	check(outcome.value == TIMED_OUT_60S, "T13: the abort names the budget and the knob")
	check(outcome.abandon == "timeout", "T13: the abort says it was the budget, not a yield")
	check(cancelled, "T13: an elapsed budget runs the cleanup")
	check(coroutine.status(parkedThread) == "dead", "T13: the abandoned thunk is closed")
	check(not isWatching(), "T13: the watch is disconnected after a timeout")
end

const function testWarningDisarmsTheBudget()
	const outcome = guardInThread(parkForever, { timeoutMs = 60_000 })

	check(#armed == 1, "T14: the budget is armed while the run is only slow")

	emit(YIELD_WARNING, WARNING)

	check(outcome.abandon == "infinite-yield", "T14: the warning is what ended it, not the budget")
	check(#armed == 0, "T14: ending the run disarms the budget")
end

const function testNoBudgetArmsNoDeadline()
	const zero = guardInThread(parkForever, { timeoutMs = 0 })
	check(#armed == 0, "T15: a zero budget arms no deadline")
	emit(YIELD_WARNING, WARNING)
	check(
		zero.ok == false and zero.abandon == "infinite-yield",
		"T15: the run still ends on the warning"
	)

	const absent = guardInThread(parkForever, {})
	check(#armed == 0, "T15: an absent budget arms no deadline")
	emit(YIELD_WARNING, WARNING)
	check(
		absent.ok == false and absent.abandon == "infinite-yield",
		"T15: that run ends on the warning too"
	)
end

const function testRunWithinBudgetKeepsItsResult()
	const outcome = guardInThread(function()
		return "value"
	end, { timeoutMs = 60_000 })

	check(outcome.ok == true, "T16: a run within budget reports its own outcome")
	check(outcome.value == "value", "T16: the thunk's value is passed through")
	check(outcome.abandon == nil, "T16: a run that finished did not run out of time")
end

const function testBudgetCoversWorkBeforeTheFirstYield()
	local cancelled = false
	const outcome = guardInThread(function()
		elapse()
		parkForever()
	end, {
		onAbandon = function()
			cancelled = true
		end,
		timeoutMs = 60_000,
	})

	check(outcome.done, "T17: a budget spent before the first yield never parks the caller")
	check(outcome.ok == false, "T17: it is still a failure")
	check(outcome.abandon == "timeout", "T17: it is reported as the budget, not a yield")
	check(outcome.value == TIMED_OUT_60S, "T17: the abort names the budget and the knob")
	check(cancelled, "T17: it runs the cleanup like any other abandon")
	check(not isWatching(), "T17: the watch is disconnected")
end

const function testAbandonNoteIsAppended()
	local asked = 0
	const function note()
		asked += 1
		return 'Last test seen: "spins" in ReplicatedStorage/wedge.spec (running for 52.3s)'
	end

	const warned = guardInThread(parkForever, { abandonNote = note })
	emit(YIELD_WARNING, WARNING)
	check(
		warned.value == `{ABORT_PREFIX}{YIELD_WARNING}. {note()}`,
		`T18: a warned run appends the note, got {tostring(warned.value)}`
	)

	const expired = guardInThread(parkForever, { abandonNote = note, timeoutMs = 60_000 })
	elapse()
	check(
		expired.value == `{TIMED_OUT_60S}. {note()}`,
		`T18: an elapsed budget appends it too, got {tostring(expired.value)}`
	)

	asked = 0
	const finished = guardInThread(function()
		return "value"
	end, { abandonNote = note })
	check(finished.value == "value", "T18: a run that ended keeps its own value")
	check(asked == 0, "T18: and is never asked for a note")
end

const function testUselessNoteLeavesTheAbortAlone()
	const threw = guardInThread(parkForever, {
		abandonNote = function()
			error("the record exploded", 0)
		end,
	})
	emit(YIELD_WARNING, WARNING)
	check(threw.value == ABORT_PREFIX .. YIELD_WARNING, "T19: a throwing note is dropped")

	const empty = guardInThread(parkForever, {
		abandonNote = function()
			return ""
		end,
		timeoutMs = 60_000,
	})
	elapse()
	check(empty.value == TIMED_OUT_60S, "T19: an empty note adds no punctuation of its own")
end

const function testLateSecondWakeResumesNothing()
	local worker: thread? = nil
	local cleanupResumed = false
	const outcome = guardInThread(function()
		worker = coroutine.running()
		coroutine.yield()
		return "late"
	end, {
		onAbandon = function()
			coroutine.yield()
			cleanupResumed = true
		end,
	})

	emit(YIELD_WARNING, WARNING)
	check(not outcome.done, "T20: the yielding cleanup holds the caller")

	const ok, err = coroutine.resume(worker :: thread)

	check(ok, `T20: the late worker finishes cleanly, got {tostring(err)}`)
	check(not cleanupResumed, "T20: a late second wake resumes nothing")
end

const function testHostBudgetIncludesTimeBeforeTheGuard()
	local now = 3
	const outcome = guardInThread(parkForever, {
		hostElapsedSeconds = function()
			return now
		end,
		timeoutMs = 5_000,
	})

	elapse()
	check(not outcome.done, "the guard still waits while host time is within budget")
	now = 5
	elapse()
	check(outcome.abandon == "timeout", "host time before the guard counts toward the timeout")
	check(coroutine.status(parkedThread) == "dead", "the host deadline closes the worker")
end

const function testHostClockFailureLeavesTheEngineCapInCharge()
	for _, failAtStart in { true, false } do
		local failRead = failAtStart
		const outcome = guardInThread(parkForever, {
			hostElapsedSeconds = function()
				if failRead then
					error("clock unavailable")
				end

				return 1
			end,
			timeoutMs = 5_000,
		})
		failRead = true
		elapse()
		check(not outcome.done and #armed == 0, "a failed host clock arms no simulated timeout")
		emit(YIELD_WARNING, WARNING)
		check(
			outcome.abandon == "infinite-yield",
			"clock failure leaves the normal yield guard active"
		)
	end
end

testReturnedValueIsPassedThrough()
testThrownErrorIsPassedThrough()
testWarningWhileParkedAbortsTheRun()
testWarningBeforeParkAbortsTheRun()
testFirstWarningWins()
testUnrelatedMessagesAreIgnored()
testFinishedRunKeepsItsResult()
testWarningBetweenRunsAbortsNothing()
testAbandonedThunkCannotWakeLater()
testAbandonRunsTheCallersCleanup()
testFinishedRunSkipsTheCleanup()
testThrowingCleanupKeepsTheVerdict()
testElapsedBudgetAbortsTheRun()
testWarningDisarmsTheBudget()
testNoBudgetArmsNoDeadline()
testRunWithinBudgetKeepsItsResult()
testBudgetCoversWorkBeforeTheFirstYield()
testAbandonNoteIsAppended()
testUselessNoteLeavesTheAbortAlone()
testLateSecondWakeResumesNothing()
testHostBudgetIncludesTimeBeforeTheGuard()
testHostClockFailureLeavesTheEngineCapInCharge()

print("ALL OK")
