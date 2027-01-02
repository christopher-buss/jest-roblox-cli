--!nonstrict
-- The spec fills the placeholder globals before the script runs.
const Envelope = __MODULE__

const function checkEqual(actual: unknown, expected: unknown, message: string)
	if actual ~= expected then
		error(`{message}: expected {tostring(expected)}, got {tostring(actual)}`, 0)
	end
end

const failure = Envelope.failure("boom")
checkEqual(failure.success, false, "a failure reports no success")
checkEqual(failure.err, "boom", "a failure carries its error")

const entries = {}
const plain = Envelope.task(entries)
checkEqual(plain.entries, entries, "a task carries its entries")
checkEqual(plain.bailed, nil, "a plain task sets no bail flag")
checkEqual(plain.gameOutputScope, nil, "a plain task sets no scope")

const stopped = Envelope.task(entries, { bailed = true, deferred = false })
checkEqual(stopped.bailed, true, "a bailed task says so")
checkEqual(stopped.deferred, nil, "a false flag stays off the wire")

const batch = Envelope.task(entries, { batch = true })
checkEqual(batch.gameOutputScope, "batch", "a batch capture names its scope")

print("ALL OK")
