--!strict
const RunOnce = require("./run-once")

type Config = RunOnce.Config

const module = {}

type ProjectEntry = {
	bannerOutput: string,
	elapsedMs: number,
	gameOutput: string,
	jestOutput: string,
	jobIndex: number?,
	timedOut: boolean?,
}

type RunHooks = {
	afterConfig: ((cfg: Config, index: number) -> ())?,
	beforeConfig: ((cfg: Config, index: number) -> ())?,
	hostElapsedSeconds: (() -> number)?,
}

function module.runProjects(
	callingScript: LuaSourceContainer,
	configs: { Config },
	hooks: RunHooks?
): { ProjectEntry }
	const entries: { ProjectEntry } = {}
	const beforeConfig = if hooks then hooks.beforeConfig else nil
	const afterConfig = if hooks then hooks.afterConfig else nil

	for index, cfg in configs do
		const outcome = RunOnce.runEntry(callingScript, cfg, {
			capture = cfg.runnerCaptureGameOutput ~= false,
			hostElapsedSeconds = if hooks then hooks.hostElapsedSeconds else nil,
			cleanUp = if afterConfig
				then function()
					afterConfig(cfg, index)
				end
				else nil,
			stage = if beforeConfig
				then function()
					beforeConfig(cfg, index)
				end
				else nil,
		})
		entries[index] = {
			jestOutput = outcome.jestOutput,
			gameOutput = outcome.gameOutput or "[]",
			bannerOutput = outcome.bannerOutput or "[]",
			elapsedMs = outcome.elapsedMs,
			jobIndex = cfg.runnerJobIndex,
			timedOut = if outcome.timedOut then true else nil,
		}
	end

	return entries
end

return module
