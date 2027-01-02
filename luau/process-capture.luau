--!strict
const InterceptWriteable = require("./intercept-writeable")
const JestPackages = require("./jest-packages")

type CapturedMessage = InterceptWriteable.CapturedMessage

const module = {}

function module.install(packages: JestPackages.Packages, messages: { CapturedMessage }): () -> ()
	const RobloxShared = (require :: (unknown) -> unknown)(
			JestPackages.robloxShared(packages)
		) :: {
			nodeUtils: {
				process: {
					stderr: InterceptWriteable.Writeable,
					stdout: InterceptWriteable.Writeable,
				},
			},
		}
	const process = RobloxShared.nodeUtils.process
	const restoreStdout = InterceptWriteable.intercept(process.stdout, messages, 0)
	const restoreStderr = InterceptWriteable.intercept(process.stderr, messages, 1)

	return function()
		restoreStdout()
		restoreStderr()
	end
end

return module
