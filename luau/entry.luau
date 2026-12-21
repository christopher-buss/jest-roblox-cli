--!strict
const HttpService = game:GetService("HttpService")

const Envelope = require("./envelope")
const Runner = require("./runner")
const hostClock = require("./host-clock")

const payload = HttpService:JSONDecode([=[__CONFIG_JSON__]=])

const entries = Runner.runProjects(script, payload.configs, {
	hostElapsedSeconds = hostClock(...),
})

return HttpService:JSONEncode(Envelope.task(entries)), "[]"
