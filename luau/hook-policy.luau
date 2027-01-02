--!strict

--[=[
	Why the Runtime Hooks of one run that only add a feature could not set up,
	one plain cause each.
]=]
export type Causes = { string }

const module = {}

--[=[
	Adds the cause of a Runtime Hook that did not set up fully, once.
	@param causes The run's causes so far.
	@param cause The cause to add, or nil for none.
]=]
function module.addCause(causes: Causes, cause: string?)
	if cause ~= nil and table.find(causes, cause) == nil then
		table.insert(causes, cause)
	end
end

--[=[
	Arms a Runtime Hook that only adds a feature. A hook that cannot arm leaves
	the run to continue without it, and its cause joins the run's causes.
	@param causes The run's causes so far.
	@param arm Arms the hook and returns what the run keeps of it.
	@return What `arm` returned, or nil when it raised.
]=]
function module.optional<T>(causes: Causes, arm: () -> T): T?
	const ok, result = pcall(arm)
	if ok then
		return result
	end

	module.addCause(causes, tostring(result))
	return nil
end

return module
