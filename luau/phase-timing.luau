--!strict
const module = {}

export type Phase = {
	name: string,
	seconds: number,
}

function module.build(enabled: boolean?, phases: { Phase }): { [string]: number }?
	if not enabled then
		return nil
	end

	const result: { [string]: number } = {}
	for _, phase in phases do
		result[phase.name] = phase.seconds
	end

	return result
end

return module
