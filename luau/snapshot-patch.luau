--!strict
const CoreScriptSyncService = require("./mock/CoreScriptSyncService")
const JestPackages = require("./jest-packages")
const createFileSystemService = require("./mock/FileSystemService")

const module = {}

const function createMockGetDataModelService(capture: createFileSystemService.Capture)
	const FileSystemService = createFileSystemService(capture)

	return function(service: string): unknown
		if service == "FileSystemService" then
			return FileSystemService
		end

		if service == "CoreScriptSyncService" then
			return CoreScriptSyncService
		end

		const success, result = pcall(function()
			const service_ = game:GetService(service)
			const _ = service_.Name
			return service_
		end)

		return if success then result else nil
	end
end

type GetDataModelService = (service: string) -> unknown

type RequireInternalModule = (self: unknown, from: unknown, to: unknown, ...unknown) -> ...unknown

type RobloxSharedExports = { getDataModelService: GetDataModelService? }

type RuntimeClass = { requireInternalModule: RequireInternalModule }

export type PatchState = {
	originalGetDataModelService: GetDataModelService?,
	originalRequireInternalModule: RequireInternalModule?,
	robloxSharedExports: RobloxSharedExports,
	Runtime: RuntimeClass?,
}

function module.patch(
	packages: JestPackages.Packages,
	capture: createFileSystemService.Capture
): PatchState
	const mockGetDataModelService = createMockGetDataModelService(capture)

	const robloxSharedInstance = JestPackages.robloxShared(packages)

	const robloxSharedExports = (require :: (unknown) -> unknown)(
			robloxSharedInstance
		) :: RobloxSharedExports
	const originalGetDataModelService = robloxSharedExports.getDataModelService
	robloxSharedExports.getDataModelService = mockGetDataModelService

	-- Snapshot before the JestRuntime lookup: workspace patch cycles share
	-- RobloxShared, so a throw would leak the mock as the next "original".
	const partialState: PatchState = {
		robloxSharedExports = robloxSharedExports,
		originalGetDataModelService = originalGetDataModelService,
		Runtime = nil,
		originalRequireInternalModule = nil,
	}

	const ok, err = pcall(function()
		const getDataModelServiceChild = robloxSharedInstance:FindFirstChild("getDataModelService")

		const Runtime = (require :: (unknown) -> unknown)(
				JestPackages.runtime(packages)
			) :: RuntimeClass
		const originalRequireInternalModule = Runtime.requireInternalModule

		Runtime.requireInternalModule = function(
			self: unknown,
			from: unknown,
			to: unknown,
			...: unknown
		): ...unknown
			const target = if to ~= nil then to else from
			if
				getDataModelServiceChild
				and typeof(target) == "Instance"
				and target == getDataModelServiceChild
			then
				return mockGetDataModelService
			end

			return originalRequireInternalModule(self, from, to, ...)
		end

		partialState.Runtime = Runtime
		partialState.originalRequireInternalModule = originalRequireInternalModule
	end)

	if not ok then
		module.unpatch(partialState)
		error(err, 0)
	end

	return partialState
end

function module.unpatch(state: PatchState?)
	if not state then
		return
	end

	if state.robloxSharedExports and state.originalGetDataModelService then
		state.robloxSharedExports.getDataModelService = state.originalGetDataModelService
	end

	if state.Runtime and state.originalRequireInternalModule then
		state.Runtime.requireInternalModule = state.originalRequireInternalModule
	end
end

return module
