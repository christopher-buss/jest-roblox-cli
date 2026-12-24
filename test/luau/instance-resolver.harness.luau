--!nonstrict
-- The spec fills the placeholder globals before the script runs.

const function check(condition: boolean, message: string)
	if not condition then
		error(message, 0)
	end
end

type FakeInstance = {
	children: { FakeInstance },
	FindFirstChild: (FakeInstance, string, boolean?) -> FakeInstance?,
	GetDescendants: (FakeInstance) -> { FakeInstance },
	Name: string,
	Parent: FakeInstance?,
}

const function makeInstance(name: string, parent: FakeInstance?): FakeInstance
	const instance = { Name = name, Parent = parent, children = {} }

	function instance.GetChildren(self)
		return self.children
	end

	function instance.GetDescendants(self)
		const result = {}
		for _, child in self.children do
			table.insert(result, child)
			for _, descendant in child:GetDescendants() do
				table.insert(result, descendant)
			end
		end

		return result
	end

	function instance.FindFirstChild(self, childName, recursive)
		const pool = if recursive then self:GetDescendants() else self.children
		for _, child in pool do
			if child.Name == childName then
				return child
			end
		end

		return nil
	end

	if parent then
		table.insert(parent.children, instance)
	end

	return instance
end

const game = makeInstance("game", nil)
function game.GetService(self, name)
	return self:FindFirstChild(name) or makeInstance(name, self)
end

const function require(target)
	if target == "./protocol" then
		return { errorCodes = {} }
	end

	if target == "./runner-error" then
		return {}
	end

	error(`unstubbed require: {tostring(target)}`, 0)
end

const function reset()
	game.children = {}
end

const InstanceResolver = __MODULE__

do
	reset()
	const decoy = makeInstance("jest-circus", makeInstance("ServerStorage", game))
	makeInstance("circus", decoy)
	const devPackages = makeInstance("DevPackages", makeInstance("ReplicatedStorage", game))
	const index = makeInstance("_Index", devPackages)
	const jest = makeInstance("Jest", devPackages)
	makeInstance("JestCircus", makeInstance("roblox_jest-runner@3.21.0", index))
	makeInstance("JestCore", makeInstance("roblox_jest-cli@3.21.0", index))
	const circusPackage =
		makeInstance("jest-circus", makeInstance("roblox_jest-circus@3.21.0", index))
	makeInstance("state", makeInstance("circus", circusPackage))
	const corePackage = makeInstance("jest-core", makeInstance("roblox_jest-core@3.21.0", index))
	makeInstance("ReporterDispatcher", corePackage)

	check(
		InstanceResolver.findSiblingPackageWithChild(
			jest,
			{ child = "circus", names = { "JestCircus", "jest-circus" } }
		) == circusPackage,
		"wally: finds jest-circus in the _Index beside Jest, past links and a package elsewhere"
	)
	check(
		InstanceResolver.findSiblingPackageWithChild(
			jest,
			{ child = "ReporterDispatcher", names = { "JestCore", "jest-core" } }
		) == corePackage,
		"wally: skips a child-less JestCore link for the real jest-core"
	)
	check(
		InstanceResolver.findSiblingPackageWithChild(
			jest,
			{ child = "circus", names = { "JestMissing" } }
		) == nil,
		"wally: returns nil when no candidate has the child"
	)
end

do
	reset()
	const elsewhere = makeInstance("jest-circus", makeInstance("ServerStorage", game))
	makeInstance("circus", elsewhere)
	const jest = makeInstance("Jest", makeInstance("DevPackages", game))

	check(
		InstanceResolver.findSiblingPackageWithChild(
			jest,
			{ child = "circus", names = { "JestCircus", "jest-circus" } }
		) == elsewhere,
		"no _Index: falls back to the whole game"
	)
end

do
	reset()
	const rbxts = makeInstance("@rbxts-js", makeInstance("node_modules", game))
	const jest = makeInstance("Jest", rbxts)
	const circusPackage = makeInstance("JestCircus", rbxts)
	makeInstance("circus", circusPackage)
	const runtime = makeInstance("JestRuntime", rbxts)

	check(
		InstanceResolver.findSiblingPackageWithChild(
			jest,
			{ child = "circus", names = { "JestCircus", "jest-circus" } }
		) == circusPackage,
		"npm: finds jest-circus beside Jest"
	)
	check(
		InstanceResolver.findSiblingPackage(jest, "JestRuntime", "jest-runtime") == runtime,
		"npm: finds JestRuntime beside Jest"
	)
end

do
	reset()
	const packages = makeInstance("Packages", game)
	const index = makeInstance("_Index", packages)
	makeInstance("Jest", makeInstance("Jest", index))
	const circusPackage = makeInstance("JestCircus", makeInstance("JestCircus", index))
	makeInstance("circus", circusPackage)
	const jest = makeInstance("Jest", packages)
	const circusLink = makeInstance("JestCircus", packages)

	check(
		InstanceResolver.findSiblingPackageWithChild(
			jest,
			{ child = "circus", names = { "JestCircus", "jest-circus" } }
		) == circusPackage,
		"rotriever: skips the JestCircus link for _Index/JestCircus/JestCircus"
	)
	check(
		InstanceResolver.findSiblingPackage(jest, "JestCircus", "jest-circus") == circusLink,
		"rotriever: a require-only lookup keeps the link beside Jest"
	)
end

print("ALL OK")
