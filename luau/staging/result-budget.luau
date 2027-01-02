--!strict
const module = {}

export type Tracker = {
	budgetBytes: number,
	largestBytes: number,
	usedBytes: number,
}

export type Measurable = {
	bannerOutput: string?,
	gameOutput: string?,
	jestOutput: string,
	pkg: string,
	project: string,
}

const DEFAULT_BUDGET_BYTES = require("../protocol").limits.resultBudgetBytes

const ENTRY_OVERHEAD_BYTES = 128

function module.new(budgetBytes: number?): Tracker
	return {
		budgetBytes = budgetBytes or DEFAULT_BUDGET_BYTES,
		largestBytes = 0,
		usedBytes = 0,
	}
end

const function encodedLength(text: string): number
	const _, specials = string.gsub(text, '[%c"\\]', "")
	return #text + specials + 2
end

function module.measure(entry: Measurable): number
	local total = ENTRY_OVERHEAD_BYTES
	total += encodedLength(entry.jestOutput)
	total += encodedLength(entry.pkg)
	total += encodedLength(entry.project)

	const gameOutput = entry.gameOutput
	if gameOutput ~= nil then
		total += encodedLength(gameOutput)
	end

	const bannerOutput = entry.bannerOutput
	if bannerOutput ~= nil then
		total += encodedLength(bannerOutput)
	end

	return total
end

function module.add(tracker: Tracker, bytes: number)
	tracker.usedBytes += bytes
	if bytes > tracker.largestBytes then
		tracker.largestBytes = bytes
	end
end

function module.fits(tracker: Tracker, bytes: number): boolean
	if tracker.usedBytes == 0 then
		return true
	end

	return tracker.usedBytes + bytes <= tracker.budgetBytes
end

function module.shouldStop(tracker: Tracker): boolean
	return not module.fits(tracker, tracker.largestBytes)
end

return module
