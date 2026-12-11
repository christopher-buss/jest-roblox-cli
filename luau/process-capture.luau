--!strict
const InstanceResolver = require("./instance-resolver")
const InterceptWriteable = require("./intercept-writeable")

type CapturedMessage = InterceptWriteable.CapturedMessage

const module = {}

function module.install(jestModule: ModuleScript, buffer: { CapturedMessage }): (() -> ())?
	const ok, restore = pcall(function(): () -> ()
		const sharedInstance = InstanceResolver.findRobloxShared(jestModule)
		assert(sharedInstance, "Could not find RobloxShared")

		const RobloxShared = (require :: (unknown) -> unknown)(sharedInstance) :: {
			nodeUtils: {
				process: {
					stderr: InterceptWriteable.Writeable,
					stdout: InterceptWriteable.Writeable,
				},
			},
		}
		const process = RobloxShared.nodeUtils.process
		const restoreStdout = InterceptWriteable.intercept(process.stdout, buffer, 0)
		const restoreStderr = InterceptWriteable.intercept(process.stderr, buffer, 1)

		return function()
			restoreStdout()
			restoreStderr()
		end
	end)

	return if ok then restore else nil
end

return module
