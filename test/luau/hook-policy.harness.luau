--!nonstrict
-- The spec fills the placeholder globals before the script runs.

const HookPolicy = __MODULE__

const NO_CIRCUS = "could not find Jest's jest-circus module"
const NO_CORE = "could not find Jest's jest-core module"

const function check(condition: boolean, message: string)
	if not condition then
		error(message, 0)
	end
end

const function testArmedHookKeepsWhatItReturned()
	const causes = {}
	const stop = function() end

	check(HookPolicy.optional(causes, function()
		return stop
	end) == stop, "an armed hook keeps what it returned")
	check(#causes == 0, "and adds no cause")
end

const function testHookThatCannotArmAddsItsCause()
	const causes = {}

	check(HookPolicy.optional(causes, function()
		error(NO_CORE, 0)
	end) == nil, "a hook that cannot arm leaves nothing to keep")
	check(#causes == 1 and causes[1] == NO_CORE, "and its plain cause joins the run's causes")
end

const function testCausesAreDeduplicated()
	const causes = {}
	HookPolicy.addCause(causes, NO_CIRCUS)
	HookPolicy.addCause(causes, nil)
	HookPolicy.addCause(causes, NO_CIRCUS)
	HookPolicy.addCause(causes, NO_CORE)

	check(#causes == 2, "each cause is kept once")
	check(causes[1] == NO_CIRCUS and causes[2] == NO_CORE, "in the order the run met them")
end

testArmedHookKeepsWhatItReturned()
testHookThatCannotArmAddsItsCause()
testCausesAreDeduplicated()

print("ALL OK")
