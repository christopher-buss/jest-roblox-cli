--!strict
const HttpService = game:GetService("HttpService")

const Envelope = require("./envelope")
const Runner = require("./runner")

const payload = HttpService:JSONDecode([=[__CONFIG_JSON__]=])

const entries = Runner.runProjects(script, payload.configs)

return HttpService:JSONEncode(Envelope.task(entries)), "[]"
