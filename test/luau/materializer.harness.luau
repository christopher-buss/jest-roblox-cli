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

const Enum = {
	RunContext = {
		Legacy = { Name = "Legacy" },
		Server = { Name = "Server" },
	},
}

const SUPERCLASS: { [string]: string } = {
	BaseScript = "LuaSourceContainer",
	Folder = "Instance",
	LocalScript = "BaseScript",
	LuaSourceContainer = "Instance",
	Model = "Instance",
	ModuleScript = "LuaSourceContainer",
	Script = "BaseScript",
}

local getDescendantsCalls = 0

const cloneCounts: { [unknown]: number } = {}

const liveArrivals: { { children: { string }, name: string } } = {}

type InstanceState = {
	attributes: { [string]: unknown },
	children: { unknown },
	destroyed: boolean?,
	fields: { [string]: unknown },
	live: boolean?,
}

const state: { [unknown]: InstanceState } = {}
const instanceMeta = {}
const methods = {}

const function newInstance(className: string, name: string)
	const instance = setmetatable({}, instanceMeta)
	state[instance] = {
		attributes = {},
		children = {},
		fields = {
			ClassName = className,
			Name = name,
			Parent = nil,
			RunContext = Enum.RunContext.Legacy,
		},
	}

	return instance
end

const function setParent(instance, parent)
	const entry = state[instance]
	check(entry.destroyed ~= true, `Parent is locked: {entry.fields.Name} was destroyed`)

	const previous = entry.fields.Parent
	if previous ~= nil then
		const siblings = state[previous].children
		const index = table.find(siblings, instance)
		if index ~= nil then
			table.remove(siblings, index)
		end
	end

	entry.fields.Parent = parent
	if parent ~= nil then
		table.insert(state[parent].children, instance)
		if state[parent].live then
			const names = {}
			for _, child in entry.children do
				table.insert(names, state[child].fields.Name)
			end

			table.insert(liveArrivals, { children = names, name = entry.fields.Name })
		end
	end
end

function methods.GetChildren(instance)
	const copy = {}
	for index, child in state[instance].children do
		copy[index] = child
	end

	return copy
end

const function collectDescendants(instance, into)
	for _, child in state[instance].children do
		table.insert(into, child)
		collectDescendants(child, into)
	end
end

function methods.GetDescendants(instance)
	getDescendantsCalls += 1
	const collected = {}
	collectDescendants(instance, collected)
	return collected
end

function methods.FindFirstChild(instance, name: string)
	for _, child in state[instance].children do
		if state[child].fields.Name == name then
			return child
		end
	end

	return nil
end

function methods.IsDescendantOf(instance, ancestor)
	local cursor = state[instance].fields.Parent
	while cursor ~= nil do
		if cursor == ancestor then
			return true
		end

		cursor = state[cursor].fields.Parent
	end

	return false
end

function methods.IsA(instance, className: string)
	local current = state[instance].fields.ClassName
	while current ~= nil do
		if current == className then
			return true
		end

		current = SUPERCLASS[current]
	end

	return false
end

function methods.Clone(instance)
	cloneCounts[instance] = (cloneCounts[instance] or 0) + 1
	const entry = state[instance]
	const copy = newInstance(entry.fields.ClassName, entry.fields.Name)
	state[copy].fields.RunContext = entry.fields.RunContext
	for key, value in entry.attributes do
		state[copy].attributes[key] = value
	end

	for _, child in entry.children do
		setParent(methods.Clone(child), copy)
	end

	return copy
end

function methods.Destroy(instance)
	setParent(instance, nil)
	state[instance].destroyed = true
	for _, child in methods.GetChildren(instance) do
		methods.Destroy(child)
	end
end

function methods.GetFullName(instance)
	const segments = {}
	local cursor = instance
	while cursor ~= nil and state[cursor].fields.ClassName ~= "DataModel" do
		table.insert(segments, 1, state[cursor].fields.Name)
		cursor = state[cursor].fields.Parent
	end

	return table.concat(segments, ".")
end

function methods.GetAttribute(instance, key: string)
	return state[instance].attributes[key]
end

function methods.SetAttribute(instance, key: string, value: unknown)
	state[instance].attributes[key] = value
end

function methods.GetService(instance, name: string)
	const existing = methods.FindFirstChild(instance, name)
	check(existing ~= nil, `GetService: no such service {name}`)
	return existing
end

instanceMeta.__index = function(instance, key)
	const method = methods[key]
	if method ~= nil then
		return function(_, ...)
			return method(instance, ...)
		end
	end

	return state[instance].fields[key]
end

instanceMeta.__newindex = function(instance, key, value)
	if key == "Parent" then
		setParent(instance, value)
		return
	end

	state[instance].fields[key] = value
end

const game = newInstance("DataModel", "game")
for _, serviceName in
	{
		"Lighting",
		"ReplicatedStorage",
		"ServerScriptService",
		"ServerStorage",
		"StarterPlayer",
		"Workspace",
	}
do
	const service = newInstance(serviceName, serviceName)
	state[service].live = true
	setParent(service, game)
end

const StarterPlayer = methods.FindFirstChild(game, "StarterPlayer")
setParent(newInstance("StarterPlayerScripts", "StarterPlayerScripts"), StarterPlayer)
const Workspace = methods.FindFirstChild(game, "Workspace")
const Terrain = newInstance("Terrain", "Terrain")
setParent(Terrain, Workspace)

const Materializer = __MODULE__
const StagedPlace = (__PROTOCOL_MODULE__).stagedPlace

const ServerStorage = methods.FindFirstChild(game, "ServerStorage")
const ReplicatedStorage = methods.FindFirstChild(game, "ReplicatedStorage")
const Lighting = methods.FindFirstChild(game, "Lighting")
const stage = newInstance("Folder", StagedPlace.stageKey)
setParent(stage, ServerStorage)

const DEPTH = 14

type StageOptions = { runContextScripts: boolean?, service: string? }

const function stagePackage(pkgName: string, options: StageOptions?)
	const settings: StageOptions = options or {}
	const staged = newInstance("Folder", pkgName)
	if settings.runContextScripts then
		methods.SetAttribute(staged, StagedPlace.runContextAttribute, true)
	end

	setParent(staged, stage)

	const stagedService = newInstance("Folder", settings.service or "ReplicatedStorage")
	setParent(stagedService, staged)

	return stagedService
end

const function stageDeepPackage(pkgName: string, runContextScripts: boolean)
	const stagedService = stagePackage(pkgName, { runContextScripts = runContextScripts })

	local nodeCount = 0
	local cursor = newInstance("Folder", "chain")
	nodeCount += 1
	setParent(cursor, stagedService)

	for level = 2, DEPTH do
		const child = newInstance("Folder", `level{level}`)
		nodeCount += 1
		setParent(child, cursor)
		cursor = child
	end

	const serverScript = newInstance("Script", "deepServer")
	nodeCount += 1
	setParent(serverScript, cursor)

	const localScript = newInstance("LocalScript", "deepClient")
	nodeCount += 1
	setParent(localScript, cursor)

	const moduleScript = newInstance("ModuleScript", "deepModule")
	nodeCount += 1
	setParent(moduleScript, cursor)

	return nodeCount
end

const function testRestoreRunContextIsLinear()
	const nodeCount = stageDeepPackage("deep", true)

	getDescendantsCalls = 0
	Materializer.materialize("deep")

	check(
		getDescendantsCalls <= nodeCount,
		string.format(
			"T1: run-context restore must visit the staged tree linearly, but made %d GetDescendants calls for %d instances",
			getDescendantsCalls,
			nodeCount
		)
	)
end

const function testRestoreRunContextReachesEveryDepth()
	local cursor = methods.FindFirstChild(ReplicatedStorage, "chain")
	check(cursor ~= nil, "T2: chain materialized into ReplicatedStorage")

	for level = 2, DEPTH do
		cursor = methods.FindFirstChild(cursor, `level{level}`)
		check(cursor ~= nil, `T2: chain reaches level{level}`)
	end

	const serverScript = methods.FindFirstChild(cursor, "deepServer")
	check(serverScript ~= nil, "T2: deep Script materialized")
	check(
		serverScript.RunContext == Enum.RunContext.Server,
		"T2: deep Script restored to RunContext.Server"
	)

	const localScript = methods.FindFirstChild(cursor, "deepClient")
	check(localScript ~= nil, "T2: deep LocalScript materialized")
	check(localScript.RunContext == Enum.RunContext.Legacy, "T2: deep LocalScript left legacy")

	const moduleScript = methods.FindFirstChild(cursor, "deepModule")
	check(moduleScript ~= nil, "T2: deep ModuleScript materialized")
	check(moduleScript.RunContext == Enum.RunContext.Legacy, "T2: deep ModuleScript left legacy")
end

const function testResetClearsMaterialized()
	Materializer.reset()

	check(
		methods.FindFirstChild(ReplicatedStorage, "chain") == nil,
		"T3: reset removed the materialized chain"
	)
	check(#methods.GetChildren(ReplicatedStorage) == 0, "T3: live service left empty")
end

const function testWithoutRunContextAttribute()
	const nodeCount = stageDeepPackage("legacy", false)

	getDescendantsCalls = 0
	Materializer.materialize("legacy")

	check(
		getDescendantsCalls <= nodeCount,
		string.format(
			"T4: legacy-script package must walk linearly, but made %d GetDescendants calls for %d instances",
			getDescendantsCalls,
			nodeCount
		)
	)

	local cursor = methods.FindFirstChild(ReplicatedStorage, "chain")
	for level = 2, DEPTH do
		cursor = methods.FindFirstChild(cursor, `level{level}`)
	end

	const serverScript = methods.FindFirstChild(cursor, "deepServer")
	check(
		serverScript.RunContext == Enum.RunContext.Legacy,
		"T4: Script left legacy when the package did not opt in"
	)

	Materializer.reset()
end

const function testCollisionMaterializesNothing()
	const liveModule = newInstance("ModuleScript", "Shared")
	setParent(liveModule, ReplicatedStorage)

	const stagedService = stagePackage("collide")
	setParent(newInstance("Folder", "Before"), stagedService)
	setParent(newInstance("ModuleScript", "Shared"), stagedService)

	const ok, message = pcall(function()
		Materializer.materialize("collide")
	end)

	check(not ok, "T5: a collision with no merge rule must error")
	check(
		string.find(tostring(message), "ReplicatedStorage.Shared", 1, true) ~= nil,
		`T5: the message names the colliding instance, got: {tostring(message)}`
	)
	check(
		methods.FindFirstChild(ReplicatedStorage, "Before") == nil,
		"T5: the sibling staged ahead of the collision never lands"
	)
	check(
		#methods.GetChildren(ReplicatedStorage) == 1
			and methods.FindFirstChild(ReplicatedStorage, "Shared") == liveModule,
		"T5: the live instance is the only child left, and it is the original"
	)

	setParent(liveModule, nil)
end

const function testMixedContainerCollisionErrors(liveClass: string, stagedClass: string)
	const live = newInstance(liveClass, "Mixed")
	setParent(live, ReplicatedStorage)

	const pkgName = `mixed-{liveClass}-{stagedClass}`
	const stagedService = stagePackage(pkgName)
	setParent(newInstance(stagedClass, "Mixed"), stagedService)

	const ok = pcall(function()
		Materializer.materialize(pkgName)
	end)

	check(not ok, string.format("T6: staged %s over live %s must error", stagedClass, liveClass))
	check(
		methods.FindFirstChild(ReplicatedStorage, "Mixed") == live,
		string.format("T6: live %s left in place", liveClass)
	)

	setParent(live, nil)
end

const function testAllCollisionsReportedTogether()
	const first = newInstance("ModuleScript", "First")
	const second = newInstance("Script", "Second")
	setParent(first, ReplicatedStorage)
	setParent(second, ReplicatedStorage)

	const stagedService = stagePackage("two-collisions")
	setParent(newInstance("Folder", "First"), stagedService)
	setParent(newInstance("ModuleScript", "Second"), stagedService)

	const ok, message = pcall(function()
		Materializer.materialize("two-collisions")
	end)

	check(not ok, "T7: two collisions must error")
	check(
		string.find(
			tostring(message),
			"ReplicatedStorage.First: staged Folder over live ModuleScript",
			1,
			true
		) ~= nil,
		`T7: the message names the first collision, got: {tostring(message)}`
	)
	check(
		string.find(
			tostring(message),
			"ReplicatedStorage.Second: staged ModuleScript over live Script",
			1,
			true
		) ~= nil,
		`T7: the message names the second collision, got: {tostring(message)}`
	)

	setParent(first, nil)
	setParent(second, nil)
end

const function testContainersMerge(containerClass: string, childClass: string)
	const liveShared = newInstance(containerClass, "Shared")
	setParent(liveShared, ReplicatedStorage)
	const liveChild = newInstance(childClass, "Existing")
	setParent(liveChild, liveShared)

	const pkgName = `merge-{containerClass}`
	const stagedService = stagePackage(pkgName)
	const stagedShared = newInstance(containerClass, "Shared")
	setParent(stagedShared, stagedService)
	setParent(newInstance(childClass, "Added"), stagedShared)

	Materializer.materialize(pkgName)

	const label = `T10 ({containerClass}): `
	check(
		methods.FindFirstChild(ReplicatedStorage, "Shared") == liveShared,
		`{label}the live container is merged into, not replaced`
	)
	check(
		methods.FindFirstChild(liveShared, "Existing") == liveChild,
		`{label}what the live container held is untouched`
	)

	const added = methods.FindFirstChild(liveShared, "Added")
	check(added ~= nil, `{label}the staged child landed inside`)
	check(
		added.ClassName == childClass,
		`{label}the staged child kept its class, got {tostring(added.ClassName)}`
	)

	Materializer.reset()

	check(
		methods.FindFirstChild(liveShared, "Added") == nil,
		`{label}reset takes back only what the package added`
	)
	check(
		methods.FindFirstChild(liveShared, "Existing") == liveChild,
		`{label}reset leaves the live container and its own children in place`
	)

	setParent(liveShared, nil)
end

const function testStagedTerrainLandsInLiveTerrain()
	const stagedService = stagePackage("terrain", { service = "Workspace" })
	const stagedTerrain = newInstance("Folder", "Terrain")
	setParent(stagedTerrain, stagedService)
	setParent(newInstance("Folder", "TerrainChild"), stagedTerrain)

	Materializer.materialize("terrain")

	check(
		methods.FindFirstChild(Workspace, "Terrain") == Terrain,
		"T29: the live Terrain stays in place"
	)
	check(
		methods.FindFirstChild(Terrain, "TerrainChild") ~= nil,
		"T29: the staged Terrain's child landed in the live Terrain"
	)

	Materializer.reset()

	check(methods.FindFirstChild(Terrain, "TerrainChild") == nil, "T29: reset takes the child back")
end

const function testStagedSiblingsCollide()
	const stagedService = stagePackage("staged-twins")
	setParent(newInstance("ModuleScript", "Twin"), stagedService)
	setParent(newInstance("Folder", "Twin"), stagedService)

	const ok, message = pcall(function()
		Materializer.materialize("staged-twins")
	end)

	check(not ok, "T9: two staged children of one name must error")
	check(
		string.find(
			tostring(message),
			"ReplicatedStorage.Twin: staged Folder over staged ModuleScript",
			1,
			true
		) ~= nil,
		`T9: the message names the contested name and both stagings, got: {tostring(message)}`
	)
	check(#methods.GetChildren(ReplicatedStorage) == 0, "T9: neither staged child lands")
end

const function testModuleScriptStageRoot()
	const staged = newInstance("ModuleScript", "solo")
	setParent(staged, stage)

	Materializer.materialize("solo")

	const materialized = methods.FindFirstChild(ReplicatedStorage, "solo")
	check(materialized ~= nil, "T8: a ModuleScript stage root materializes")
	check(materialized ~= staged, "T8: the staged copy stays on the stage")

	Materializer.reset()
	check(methods.FindFirstChild(ReplicatedStorage, "solo") == nil, "T8: reset removes it again")

	const live = newInstance("Folder", "solo")
	setParent(live, ReplicatedStorage)

	const ok = pcall(function()
		Materializer.materialize("solo")
	end)

	check(not ok, "T8: a ModuleScript stage root that collides must error too")
	check(
		methods.FindFirstChild(ReplicatedStorage, "solo") == live,
		"T8: the live instance is left alone"
	)

	setParent(live, nil)
	setParent(staged, nil)
end

const function testPlainModelClonesWithItsClass()
	const stagedService = stagePackage("plain-model")
	const model = newInstance("Model", "Prop")
	setParent(model, stagedService)
	setParent(newInstance("Part", "Base"), model)

	Materializer.materialize("plain-model")

	const live = methods.FindFirstChild(ReplicatedStorage, "Prop")
	check(live ~= nil, "T16: the staged model materialized")
	check(live ~= model, "T16: the staged copy stays on the stage")
	check(
		live.ClassName == "Model",
		`T16: the clone kept the model's own class, got {tostring(live.ClassName)}`
	)

	const part = methods.FindFirstChild(live, "Base")
	check(part ~= nil, "T16: the model's child came with it")
	check(
		part.ClassName == "Part",
		`T16: the child kept its own class, got {tostring(part.ClassName)}`
	)

	Materializer.reset()
	check(methods.FindFirstChild(model, "Base") ~= nil, "T16: reset left the stage alone")
end

const SHARED_POOL_ATTRIBUTE = StagedPlace.sharedPoolAttribute
const POOL_KEY = "0123456789abcdef"
const MODULE_POOL_KEY = "fedcba9876543210"
const MERGE_POOL_KEY = "abcdef0123456789"

local pooledEntry
local pooledModuleEntry

const function stagePool()
	const pool = newInstance("Folder", StagedPlace.sharedPoolName)
	setParent(pool, stage)

	pooledEntry = newInstance("Folder", POOL_KEY)
	setParent(pooledEntry, pool)
	setParent(newInstance("ModuleScript", "pooledModule"), pooledEntry)
	setParent(newInstance("Script", "pooledServer"), pooledEntry)

	pooledModuleEntry = newInstance("ModuleScript", MODULE_POOL_KEY)
	setParent(pooledModuleEntry, pool)
	setParent(newInstance("ModuleScript", "nested"), pooledModuleEntry)

	const mergeEntry = newInstance("Folder", MERGE_POOL_KEY)
	setParent(mergeEntry, pool)
	const entryModules = newInstance("Folder", "node_modules")
	setParent(entryModules, mergeEntry)
	setParent(newInstance("ModuleScript", "entryModule"), entryModules)
end

const function newMarker(name: string, key: string, parent)
	const marker = newInstance("Folder", name)
	methods.SetAttribute(marker, SHARED_POOL_ATTRIBUTE, key)
	setParent(marker, parent)
	return marker
end

const function stagePooledPackage(pkgName: string, runContextScripts: boolean)
	return newMarker(
		"rbxts_include",
		POOL_KEY,
		stagePackage(pkgName, { runContextScripts = runContextScripts })
	)
end

const function testPooledMarkerResolves()
	stagePooledPackage("pooled", true)
	Materializer.materialize("pooled")

	const include = methods.FindFirstChild(ReplicatedStorage, "rbxts_include")
	check(include ~= nil, "T11: marker materialized under its own name")
	check(
		methods.FindFirstChild(include, "pooledModule") ~= nil,
		"T11: the pooled entry's children came with it"
	)
	check(
		methods.GetAttribute(include, SHARED_POOL_ATTRIBUTE) == nil,
		"T11: the marker Folder itself was not cloned"
	)
	check(include ~= pooledEntry, "T11: the pooled entry was cloned rather than reparented")

	const pooledServer = methods.FindFirstChild(include, "pooledServer")
	check(
		pooledServer.RunContext == Enum.RunContext.Server,
		"T11: run context restored on the pooled clone"
	)
	check(
		methods.FindFirstChild(pooledEntry, "pooledServer").RunContext == Enum.RunContext.Legacy,
		"T11: the pooled entry itself left untouched"
	)
end

const function testResetDestroysPooledClone()
	Materializer.reset()

	check(
		methods.FindFirstChild(ReplicatedStorage, "rbxts_include") == nil,
		"T12: reset destroyed the pooled clone"
	)
	check(#methods.GetChildren(ReplicatedStorage) == 0, "T12: live service left empty")
	check(state[pooledEntry].destroyed ~= true, "T12: the pooled entry survives the reset")
end

const function testPooledMarkerWithoutRunContext()
	stagePooledPackage("pooledLegacy", false)
	Materializer.materialize("pooledLegacy")

	const include = methods.FindFirstChild(ReplicatedStorage, "rbxts_include")
	check(include ~= nil, "T13: marker materialized under its own name")
	check(
		methods.FindFirstChild(include, "pooledServer").RunContext == Enum.RunContext.Legacy,
		"T13: pooled Script left legacy when the package did not opt in"
	)

	Materializer.reset()
end

const function testPooledMarkerMergesIntoLiveFolder()
	const live = newInstance("Folder", "rbxts_include")
	setParent(live, ReplicatedStorage)
	setParent(newInstance("ModuleScript", "liveOnly"), live)

	stagePooledPackage("pooledMerge", false)
	Materializer.materialize("pooledMerge")

	check(
		#methods.GetChildren(ReplicatedStorage) == 1,
		"T14: the pooled clone merged rather than joining as a sibling"
	)
	check(
		methods.FindFirstChild(live, "pooledModule") ~= nil,
		"T14: the pooled entry's children merged in"
	)
	check(methods.FindFirstChild(live, "liveOnly") ~= nil, "T14: what was already there survived")

	Materializer.reset()

	check(
		methods.FindFirstChild(live, "pooledModule") == nil,
		"T14: reset removed only what it merged in"
	)
	check(methods.FindFirstChild(live, "liveOnly") ~= nil, "T14: reset left the live folder alone")
	live:Destroy()
end

const function testNestedPooledMarkerResolves()
	const stagedService = stagePackage("nested", { runContextScripts = true })

	const include = newInstance("Folder", "rbxts_include")
	setParent(include, stagedService)

	const modules = newInstance("Folder", "node_modules")
	setParent(modules, include)

	newMarker("services", POOL_KEY, modules)

	Materializer.materialize("nested")

	const liveInclude = methods.FindFirstChild(ReplicatedStorage, "rbxts_include")
	const liveModules = methods.FindFirstChild(liveInclude, "node_modules")
	const services = methods.FindFirstChild(liveModules, "services")
	check(services ~= nil, "T15: the nested marker materialized under its own name")
	check(
		methods.FindFirstChild(services, "pooledModule") ~= nil,
		"T15: the nested marker resolved to the pooled entry"
	)
	check(
		methods.GetAttribute(services, SHARED_POOL_ATTRIBUTE) == nil,
		"T15: the nested marker Folder itself did not survive"
	)
	check(
		methods.FindFirstChild(services, "pooledServer").RunContext == Enum.RunContext.Server,
		"T15: run context restored on the nested pooled clone"
	)

	Materializer.reset()
	check(
		methods.FindFirstChild(ReplicatedStorage, "rbxts_include") == nil,
		"T15: reset unwound the whole cloned subtree"
	)
end

const function testMarkerChildrenMergeIntoClone()
	const marker = stagePooledPackage("markerChildren", true)

	const modules = newInstance("Folder", "node_modules")
	setParent(modules, marker)
	const ownScript = newInstance("Script", "ownServer")
	setParent(ownScript, modules)

	Materializer.materialize("markerChildren")

	check(
		#methods.GetChildren(ReplicatedStorage) == 1,
		"T16: the marker's child landed beside the clone rather than inside it"
	)

	const include = methods.FindFirstChild(ReplicatedStorage, "rbxts_include")
	check(
		methods.FindFirstChild(include, "pooledModule") ~= nil,
		"T16: the pooled entry's own children came with it"
	)

	const liveModules = methods.FindFirstChild(include, "node_modules")
	check(liveModules ~= nil, "T16: the marker's child merged into the clone")
	check(liveModules ~= modules, "T16: the marker's child was cloned, not reparented")
	check(
		methods.FindFirstChild(liveModules, "ownServer").RunContext == Enum.RunContext.Server,
		"T16: run context restored inside the marker's own child"
	)

	Materializer.reset()

	check(
		#methods.GetChildren(ReplicatedStorage) == 0,
		"T16: reset unwound the clone and everything merged into it"
	)
	check(
		methods.FindFirstChild(modules, "ownServer") == ownScript,
		"T16: the staged marker kept its own children for the next package"
	)
end

const function stageNestedMarker(pkgName: string, key: string)
	const vendor = newInstance("Folder", "Vendor")
	setParent(vendor, stagePackage(pkgName))
	return newMarker("rbxts_include", key, vendor)
end

const function testNestedMarkerKeepsItsChildren()
	const marker = stageNestedMarker("nestedChildren", POOL_KEY)

	const modules = newInstance("Folder", "node_modules")
	setParent(modules, marker)
	setParent(newInstance("ModuleScript", "ownModule"), modules)

	Materializer.materialize("nestedChildren")

	const include =
		methods.FindFirstChild(methods.FindFirstChild(ReplicatedStorage, "Vendor"), "rbxts_include")
	check(include ~= nil, "T17: the nested marker materialized under its own name")
	check(
		methods.FindFirstChild(include, "pooledModule") ~= nil,
		"T17: the pooled entry's own children came with it"
	)

	const liveModules = methods.FindFirstChild(include, "node_modules")
	check(liveModules ~= nil, "T17: the nested marker's child moved into the resolution")
	check(
		methods.FindFirstChild(liveModules, "ownModule") ~= nil,
		"T17: the nested marker's child came whole"
	)
	check(
		methods.FindFirstChild(marker, "node_modules") == modules,
		"T17: the staged marker kept its own children for the next package"
	)

	Materializer.reset()
end

const function testMarkerHalvesMergeIntoLiveFolder()
	const live = newInstance("Folder", "rbxts_include")
	setParent(live, ReplicatedStorage)

	const marker = newMarker("rbxts_include", MERGE_POOL_KEY, stagePackage("markerHalves"))
	const modules = newInstance("Folder", "node_modules")
	setParent(modules, marker)
	setParent(newInstance("ModuleScript", "ownModule"), modules)

	Materializer.materialize("markerHalves")

	check(#methods.GetChildren(live) == 1, "T20: the name both halves hold landed once")

	const liveModules = methods.FindFirstChild(live, "node_modules")
	check(liveModules ~= nil, "T20: and it landed under that name")
	check(
		methods.FindFirstChild(liveModules, "entryModule") ~= nil,
		"T20: what the pooled half held is inside it"
	)
	check(
		methods.FindFirstChild(liveModules, "ownModule") ~= nil,
		"T20: what the marker's half held is too"
	)

	Materializer.reset()

	check(
		methods.FindFirstChild(live, "node_modules") == nil,
		"T20: reset unwound both halves together"
	)
	live:Destroy()
end

const function getModule(from: { Parent: unknown }, scope: string, packageName: string)
	local cursor = from.Parent
	while cursor ~= nil do
		const modules = methods.FindFirstChild(cursor, "node_modules")
		if modules ~= nil then
			return methods.FindFirstChild(methods.FindFirstChild(modules, scope), packageName)
		end

		cursor = cursor.Parent
	end

	return nil
end

const function testPooledModuleScriptResolves()
	const stagedService = stagePackage("pooledModuleScript")

	const include = newInstance("Folder", "rbxts_include")
	setParent(include, stagedService)
	const runtimeLib = newInstance("ModuleScript", "RuntimeLib")
	setParent(runtimeLib, include)

	const modules = newInstance("Folder", "node_modules")
	setParent(modules, include)
	const scope = newInstance("Folder", "@rbxts")
	setParent(scope, modules)
	const marker = newMarker("services", MODULE_POOL_KEY, scope)
	setParent(newInstance("ModuleScript", "ownModule"), marker)

	Materializer.materialize("pooledModuleScript")

	const liveInclude = methods.FindFirstChild(ReplicatedStorage, "rbxts_include")
	const liveModules = methods.FindFirstChild(liveInclude, "node_modules")
	const services =
		methods.FindFirstChild(methods.FindFirstChild(liveModules, "@rbxts"), "services")
	check(services ~= nil, "T18: the marker materialized under its own name")
	check(services:IsA("ModuleScript"), "T18: the pooled ModuleScript is what stands there")
	check(
		methods.GetAttribute(services, SHARED_POOL_ATTRIBUTE) == nil,
		"T18: the marker Folder did not survive materialize"
	)
	check(
		methods.FindFirstChild(services, "nested") ~= nil,
		"T18: the pooled ModuleScript's own children came with it"
	)
	check(
		methods.FindFirstChild(services, "ownModule") ~= nil,
		"T18: the marker's own child merged into the ModuleScript"
	)

	const liveRuntimeLib = methods.FindFirstChild(liveInclude, "RuntimeLib")
	check(
		getModule(liveRuntimeLib, "@rbxts", "services") == services,
		"T18: a getModule walk reaches the same instance"
	)

	Materializer.reset()
	check(
		#methods.GetChildren(ReplicatedStorage) == 0,
		"T18: reset unwound the pooled ModuleScript"
	)
end

const function testPooledCloneGoesLiveWhole()
	const marker = stagePooledPackage("wholeOnArrival", true)
	setParent(newInstance("Folder", "node_modules"), marker)

	table.clear(liveArrivals)
	Materializer.materialize("wholeOnArrival")

	check(#liveArrivals == 1, `T19: one clone entered a live service, got {#liveArrivals}`)

	const arrival = liveArrivals[1]
	check(arrival.name == "rbxts_include", "T19: the clone that arrived is the resolution")
	check(
		table.find(arrival.children, "node_modules") ~= nil,
		"T19: the marker's own child was inside the clone before it went live"
	)
	check(
		table.find(arrival.children, "pooledModule") ~= nil,
		"T19: the pooled entry's own children were too"
	)

	Materializer.reset()
end

const function testNestedMarkerChildCollides()
	const marker = stageNestedMarker("nestedCollide", POOL_KEY)
	setParent(newInstance("Folder", "pooledModule"), marker)

	const ok, message = pcall(function()
		Materializer.materialize("nestedCollide")
	end)

	check(not ok, "T21: a nested marker's colliding child must error")
	check(
		string.find(
			tostring(message),
			"rbxts_include.pooledModule: staged Folder over staged ModuleScript",
			1,
			true
		) ~= nil,
		`T21: the message names both instances, got: {tostring(message)}`
	)
	check(#methods.GetChildren(ReplicatedStorage) == 0, "T21: nothing materialized")
end

const function testNestedMarkerChildMerges()
	const marker = stageNestedMarker("nestedMerge", MERGE_POOL_KEY)
	const modules = newInstance("Folder", "node_modules")
	setParent(modules, marker)
	setParent(newInstance("ModuleScript", "ownModule"), modules)

	Materializer.materialize("nestedMerge")

	const vendor = methods.FindFirstChild(ReplicatedStorage, "Vendor")
	const include = methods.FindFirstChild(vendor, "rbxts_include")
	check(include ~= nil, "T22: the nested marker materialized under its own name")
	check(#methods.GetChildren(include) == 1, "T22: the name both halves hold landed once")

	const liveModules = methods.FindFirstChild(include, "node_modules")
	check(
		methods.FindFirstChild(liveModules, "entryModule") ~= nil,
		"T22: what the pooled half held is inside it"
	)
	check(
		methods.FindFirstChild(liveModules, "ownModule") ~= nil,
		"T22: what the marker's half held is too"
	)

	Materializer.reset()
end

const function testMarkerInsideNestedMarkerChildren()
	const marker = stageNestedMarker("nestedTwice", POOL_KEY)
	newMarker("services", MODULE_POOL_KEY, marker)

	cloneCounts[pooledModuleEntry] = 0
	Materializer.materialize("nestedTwice")

	const vendor = methods.FindFirstChild(ReplicatedStorage, "Vendor")
	const include = methods.FindFirstChild(vendor, "rbxts_include")
	const services = methods.FindFirstChild(include, "services")
	check(services ~= nil, "T23: the marker a marker declared resolved under its own name")
	check(services:IsA("ModuleScript"), "T23: to the entry it names")
	check(
		methods.FindFirstChild(services, "nested") ~= nil,
		"T23: carrying the entry's own children"
	)
	check(
		cloneCounts[pooledModuleEntry] == 1,
		`T23: the pooled entry was cloned once, got {cloneCounts[pooledModuleEntry]}`
	)

	Materializer.reset()
end

const function addStudioLightingDefaults()
	const bloom = newInstance("BloomEffect", "Bloom")
	setParent(bloom, Lighting)
	setParent(newInstance("ColorGradingEffect", "ColorGrading"), Lighting)
	return bloom
end

const function testStagedEffectReplacesStudioDefault()
	const studioBloom = addStudioLightingDefaults()

	setParent(
		newInstance("BloomEffect", "Bloom"),
		stagePackage("studioLit", { service = "Lighting" })
	)

	Materializer.materialize("studioLit")

	const bloom = methods.FindFirstChild(Lighting, "Bloom")
	check(bloom ~= nil and bloom ~= studioBloom, "T24: Lighting.Bloom is the staged effect")
	check(#methods.GetChildren(Lighting) == 1, "T24: Studio's ColorGrading went too")

	Materializer.reset()
end

const function testUndeclaredLightingCleared()
	testStagedTerrainLandsInLiveTerrain()
	addStudioLightingDefaults()
	setParent(newInstance("Sky", "Sky"), Lighting)
	stagePackage("unlit")

	Materializer.materialize("unlit")

	check(#methods.GetChildren(Lighting) == 0, "T25: every undeclared Lighting child removed")

	Materializer.reset()
end

testRestoreRunContextIsLinear()
testRestoreRunContextReachesEveryDepth()
testResetClearsMaterialized()
testWithoutRunContextAttribute()
testCollisionMaterializesNothing()
testMixedContainerCollisionErrors("ModuleScript", "Folder")
testMixedContainerCollisionErrors("Folder", "ModuleScript")
testAllCollisionsReportedTogether()
testContainersMerge("Folder", "ModuleScript")
testContainersMerge("Model", "Part")
testStagedSiblingsCollide()
testModuleScriptStageRoot()
testPlainModelClonesWithItsClass()

stagePool()
testPooledMarkerResolves()
testResetDestroysPooledClone()
testPooledMarkerWithoutRunContext()
testPooledMarkerMergesIntoLiveFolder()
testNestedPooledMarkerResolves()
testMarkerChildrenMergeIntoClone()
testNestedMarkerKeepsItsChildren()
testPooledModuleScriptResolves()
testPooledCloneGoesLiveWhole()
testMarkerHalvesMergeIntoLiveFolder()
testNestedMarkerChildCollides()
testNestedMarkerChildMerges()
testMarkerInsideNestedMarkerChildren()
testStagedEffectReplacesStudioDefault()
testUndeclaredLightingCleared()

print("ALL OK")
