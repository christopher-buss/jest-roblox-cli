--!strict
const HttpService = game:GetService("HttpService")

const Envelope = require("./envelope")
const Runner = require("./runner")

const payload = HttpService:JSONDecode([=[__CONFIG_JSON__]=])

const hostElapsedSeconds = ...

const entries = Runner.runProjects(script, payload.configs, {
	hostElapsedSeconds = if typeof(hostElapsedSeconds) == "function"
		then hostElapsedSeconds
		else nil,
})

return HttpService:JSONEncode(Envelope.task(entries)), "[]"
