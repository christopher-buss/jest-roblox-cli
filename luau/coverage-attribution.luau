--!strict
type FileHitCounts = { s: { number } }
export type HitTableByFile = { [string]: FileHitCounts }

type FileStatementDelta = { hits: { number }, s: { number } }
export type CoverageDeltaByFile = { [string]: FileStatementDelta }

const module = {}

function module.snapshot(coverage: HitTableByFile): HitTableByFile
	const baseline: HitTableByFile = {}
	for fileKey, fileHitCounts in coverage do
		const statementCounts: { number } = {}
		for statementId, hitCount in fileHitCounts.s do
			statementCounts[statementId] = hitCount
		end

		baseline[fileKey] = { s = statementCounts }
	end

	return baseline
end

function module.diff(before: HitTableByFile, after: HitTableByFile): CoverageDeltaByFile
	const delta: CoverageDeltaByFile = {}
	for fileKey, afterCounts in after do
		const beforeCounts = before[fileKey]
		const coveredStatementIds: { number } = {}
		const hits: { number } = {}

		for statementId, afterHitCount in afterCounts.s do
			const beforeHitCount = if beforeCounts then beforeCounts.s[statementId] or 0 else 0
			if afterHitCount > beforeHitCount then
				table.insert(coveredStatementIds, statementId)
				table.insert(hits, afterHitCount - beforeHitCount)
			end
		end

		if #coveredStatementIds > 0 then
			delta[fileKey] = { hits = hits, s = coveredStatementIds }
		end
	end

	return delta
end

return module
