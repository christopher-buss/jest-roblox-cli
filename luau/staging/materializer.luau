--!strict
const Lighting = game:GetService("Lighting")
const ReplicatedStorage = game:GetService("ReplicatedStorage")
const ServerStorage = game:GetService("ServerStorage")

const StagedPlace = require("../protocol").stagedPlace

const module = {}

const materialized: { Instance } = {}

const RUN_CONTEXT_ATTRIBUTE = StagedPlace.runContextAttribute
const SHARED_POOL_ATTRIBUTE = StagedPlace.sharedPoolAttribute
const SHARED_POOL_NAME = StagedPlace.sharedPoolName
const NESTED_PINNED_CLASSES: { [string]: { string } } = StagedPlace.nestedPinnedClasses

const function restoreOne(instance: Instance)
	if instance:IsA("Script") and instance.RunContext == Enum.RunContext.Legacy then
		-- Some runtimes refuse this write; the script then stays legacy.
		pcall(function()
			instance.RunContext = Enum.RunContext.Server
		end)
	end
end

const function restoreRunContext(root: Instance)
	restoreOne(root)
	for _, descendant in root:GetDescendants() do
		restoreOne(descendant)
	end
end

const function clearUndeclaredLighting()
	for _, child in Lighting:GetChildren() do
		child:Destroy()
	end
end

const function isContainer(instance: Instance): boolean
	return instance:IsA("Folder") or instance:IsA("Model")
end

const function isLive(instance: Instance): boolean
	return instance:IsDescendantOf(game)
end

const function pooledEntry(pool: Instance?, source: Instance): Instance?
	if pool == nil then
		return nil
	end

	const key = source:GetAttribute(SHARED_POOL_ATTRIBUTE)
	if typeof(key) ~= "string" then
		return nil
	end

	const entry = pool:FindFirstChild(key)
	assert(entry, `no pooled entry for {key}`)
	return entry
end

type Step = { clone: Instance, dest: Instance }
type Plan = {
	add: (children: { Instance }, dest: Instance) -> (),
	collisions: { string },
	steps: { Step },
}

const function newPlan(pool: Instance?): Plan
	const claimed: { [Instance]: { [string]: Instance } } = {}
	const collisions: { string } = {}
	const steps: { Step } = {}

	local resolveNestedMarkers: (root: Instance) -> ()

	const function add(children: { Instance }, dest: Instance)
		local held = claimed[dest]
		if held == nil then
			held = {}
			claimed[dest] = held
		end

		const destIsLive = isLive(dest)

		for _, child in children do
			const entry = pooledEntry(pool, child)
			const source = entry or child
			const occupied = held[child.Name] or dest:FindFirstChild(child.Name)

			if occupied ~= nil and not (isContainer(occupied) and isContainer(source)) then
				table.insert(
					collisions,
					string.format(
						"%s.%s: staged %s over %s%s",
						dest:GetFullName(),
						child.Name,
						source.ClassName,
						if isLive(occupied) then "live " else "staged ",
						occupied.ClassName
					)
				)
			elseif occupied ~= nil then
				add(source:GetChildren(), occupied)
				if entry ~= nil then
					add(child:GetChildren(), occupied)
				end
			else
				const moved = entry == nil and not isLive(child)
				local resolved
				if moved then
					resolved = child
				else
					resolved = source:Clone()
					resolved.Name = child.Name
				end

				held[child.Name] = resolved

				if entry ~= nil then
					add(child:GetChildren(), resolved)
				elseif not moved and pool ~= nil and not child:IsDescendantOf(pool) then
					resolveNestedMarkers(resolved)
				end

				if destIsLive then
					table.insert(steps, { clone = resolved, dest = dest })
				else
					resolved.Parent = dest
				end
			end
		end
	end

	resolveNestedMarkers = function(root: Instance)
		for _, descendant in root:GetDescendants() do
			-- `Destroy` clears Parent on a removed subtree; skip those.
			if descendant.Parent ~= nil and pooledEntry(pool, descendant) ~= nil then
				const host = descendant.Parent
				-- Unparent first: the resolution lands where the marker stands.
				descendant.Parent = nil
				add({ descendant }, host)
				descendant:Destroy()
			end
		end
	end

	return { add = add, collisions = collisions, steps = steps }
end

function module.reset()
	for index = #materialized, 1, -1 do
		const instance = materialized[index]
		if instance and instance.Parent then
			instance:Destroy()
		end
	end

	table.clear(materialized)
end

const function planService(plan: Plan, stagedSvc: Instance, liveSvc: Instance)
	const pinned = NESTED_PINNED_CLASSES[stagedSvc.Name] or {}
	const children = {}
	for _, stagedChild in stagedSvc:GetChildren() do
		const liveChild = if table.find(pinned, stagedChild.Name)
			then liveSvc:FindFirstChild(stagedChild.Name)
			else nil
		if liveChild then
			plan.add(stagedChild:GetChildren(), liveChild)
		else
			table.insert(children, stagedChild)
		end
	end

	plan.add(children, liveSvc)
end

function module.materialize(pkgName: string)
	const stage = ServerStorage:FindFirstChild(StagedPlace.stageKey)
	assert(stage, `ServerStorage.{StagedPlace.stageKey} missing`)

	const staged = stage:FindFirstChild(pkgName)
	assert(staged, `no stage for {pkgName}`)

	clearUndeclaredLighting()

	const runContextScripts = staged:GetAttribute(RUN_CONTEXT_ATTRIBUTE) == true
	const pool = stage:FindFirstChild(SHARED_POOL_NAME)
	const plan = newPlan(pool)

	if staged:IsA("ModuleScript") then
		plan.add({ staged }, ReplicatedStorage)
	else
		for _, stagedSvc in staged:GetChildren() do
			const liveSvc = game:FindFirstChild(stagedSvc.Name)
			if liveSvc then
				planService(plan, stagedSvc, liveSvc)
			end
		end
	end

	if #plan.collisions > 0 then
		error(
			string.format(
				"materialize %s: staged instances collide, and only Folder/Model pairs merge:\n  %s",
				pkgName,
				table.concat(plan.collisions, "\n  ")
			),
			0
		)
	end

	for _, step in plan.steps do
		-- Before parenting: a script starts running once it is live.
		if runContextScripts then
			restoreRunContext(step.clone)
		end

		step.clone.Parent = step.dest
		table.insert(materialized, step.clone)
	end
end

return module
