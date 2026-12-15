--!strict
export type CircusFn = (...unknown) -> ...unknown

type Hook = { fn: CircusFn }
type TestEntry = { name: string, fn: CircusFn?, parent: DescribeBlock?, type: "test" }
type DescribeBlock = {
	name: string,
	children: { DescribeBlock | TestEntry },
	hooks: { Hook },
	parent: DescribeBlock?,
	type: "describeBlock",
}
type CircusState = { rootDescribeBlock: DescribeBlock }

const module = {}

-- jest-circus's getTestID, which is also how Jest builds `fullName`.
const function testId(test: TestEntry): string
	const titles = {}
	local block: DescribeBlock | TestEntry = test
	while block.parent ~= nil do
		table.insert(titles, 1, block.name)
		block = block.parent
	end

	return table.concat(titles, " ")
end

function module.visit(
	state: unknown,
	onTest: (TestEntry, string, number) -> (),
	onHook: ((Hook) -> ())?
)
	local position = 0
	-- Positions follow jest-circus's makeTestResults, which orders a file's results.
	const function visitBlock(block: DescribeBlock)
		if onHook ~= nil then
			for _, hook in block.hooks do
				onHook(hook)
			end
		end

		for _, child in block.children do
			if child.type == "describeBlock" then
				visitBlock(child)
			elseif child.type == "test" then
				position += 1
				onTest(child, testId(child), position)
			end
		end
	end

	visitBlock((state :: CircusState).rootDescribeBlock)
end

return module
