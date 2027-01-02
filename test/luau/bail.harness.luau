--!nonstrict
-- The spec fills the placeholder globals before the script runs.

const Bail = __MODULE__

const function fail(message: string)
	error(message, 0)
end

const function check(condition: boolean, message: string)
	if not condition then
		fail(message)
	end
end

const function newMap(options: { stored: unknown?, throwOnGet: boolean?, throwOnSet: boolean? }?)
	const settings = options or {}
	const map = {
		getCalls = 0,
		setCalls = {},
		stored = settings.stored,
	}

	function map:GetAsync(key: string)
		self.getCalls += 1
		if settings.throwOnGet then
			error("GetAsync failed")
		end

		return if key == Bail.SIGNAL_KEY then self.stored else nil
	end

	function map:SetAsync(key: string, value: unknown, ttl: number)
		if settings.throwOnSet then
			error("SetAsync failed")
		end

		table.insert(self.setCalls, { key = key, ttl = ttl, value = value })
		return true
	end

	return map
end

const function testDisabledNeverStops()
	const state = Bail.new({ enabled = false, ttlSeconds = 600 })
	Bail.observe(state, false)

	check(not Bail.shouldStop(state), "B1: bail disabled must not stop on a failure")
end

const function testPassingPackageDoesNotTrip()
	const state = Bail.new({ enabled = true, ttlSeconds = 600 })
	Bail.observe(state, true)

	check(not Bail.shouldStop(state), "B2: a passing package must not trip bail")
end

const function testFailingPackageTrips()
	const state = Bail.new({ enabled = true, ttlSeconds = 600 })
	Bail.observe(state, false)

	check(Bail.shouldStop(state), "B3: a failing package must trip bail")
end

const function testTripBroadcastsSignal()
	const map = newMap()
	const state = Bail.new({ enabled = true, map = map, ttlSeconds = 300 })
	Bail.observe(state, false)

	check(#map.setCalls == 1, "B4: a trip writes exactly one signal")
	const write = map.setCalls[1]
	check(write.key == Bail.SIGNAL_KEY, "B4: the signal uses the reserved key")
	check(write.ttl == 300, "B4: the signal carries the run TTL")
end

const function testPassDoesNotBroadcast()
	const map = newMap()
	const state = Bail.new({ enabled = true, map = map, ttlSeconds = 600 })
	Bail.observe(state, true)

	check(#map.setCalls == 0, "B5: a passing package broadcasts nothing")
end

const function testSiblingSignalStops()
	const map = newMap({ stored = { bailed = true } })
	const state = Bail.new({ enabled = true, map = map, ttlSeconds = 600 })

	check(Bail.shouldStop(state), "B6: a sibling's signal must stop this task")
end

const function testEmptyMapKeepsGoing()
	const map = newMap()
	const state = Bail.new({ enabled = true, map = map, ttlSeconds = 600 })

	check(not Bail.shouldStop(state), "B7: an unsignalled map must not stop the task")
end

const function testDisabledNeverReadsMap()
	const map = newMap({ stored = { bailed = true } })
	const state = Bail.new({ enabled = false, map = map, ttlSeconds = 600 })

	check(not Bail.shouldStop(state), "B8: bail disabled ignores a stale signal")
	check(map.getCalls == 0, "B8: bail disabled spends no read")
end

const function testTrippedStopsReading()
	const map = newMap()
	const state = Bail.new({ enabled = true, map = map, ttlSeconds = 600 })
	Bail.observe(state, false)

	check(Bail.shouldStop(state), "B9: a tripped state stops")
	check(map.getCalls == 0, "B9: a tripped state reads no further")
end

const function testReadFailureIsNotFatal()
	const map = newMap({ throwOnGet = true })
	const state = Bail.new({ enabled = true, map = map, ttlSeconds = 600 })

	check(not Bail.shouldStop(state), "B10: a failed read must not stop the task")
end

const function testIsEnabledReportsTheFlag()
	check(
		Bail.isEnabled(Bail.new({ enabled = true, ttlSeconds = 600 })),
		"B12: --bail reads as enabled"
	)
	check(
		not Bail.isEnabled(Bail.new({ enabled = false, ttlSeconds = 600 })),
		"B12: no --bail reads as disabled"
	)
	check(
		not Bail.isEnabled(Bail.new({ ttlSeconds = 600 })),
		"B12: an absent flag reads as disabled"
	)
end

const function testWriteFailureStillTripsLocally()
	const map = newMap({ throwOnSet = true })
	const state = Bail.new({ enabled = true, map = map, ttlSeconds = 600 })
	Bail.observe(state, false)

	check(Bail.shouldStop(state), "B11: a failed broadcast still trips locally")
end

testDisabledNeverStops()
testPassingPackageDoesNotTrip()
testFailingPackageTrips()
testTripBroadcastsSignal()
testPassDoesNotBroadcast()
testSiblingSignalStops()
testEmptyMapKeepsGoing()
testDisabledNeverReadsMap()
testTrippedStopsReading()
testReadFailureIsNotFatal()
testWriteFailureStillTripsLocally()
testIsEnabledReportsTheFlag()

print("ALL OK")
