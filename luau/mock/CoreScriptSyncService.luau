--!strict
const dataModelPath = require("../data-model-path")

const CoreScriptSyncService = {}

function CoreScriptSyncService:GetScriptFilePath(instance: Instance): string
	return dataModelPath(instance)
end

return CoreScriptSyncService
