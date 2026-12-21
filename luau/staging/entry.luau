--!strict
const HttpService = game:GetService("HttpService")

const EmbeddedRunner = require("./embedded-runner")
const Envelope = require("../envelope")
const hostClock = require("../host-clock")

type Payload = EmbeddedRunner.Payload
type ResultEntry = EmbeddedRunner.ResultEntry
type RunOutcome = EmbeddedRunner.RunOutcome

const payload: Payload = HttpService:JSONDecode([==[__CONFIG_JSON__]==]) :: Payload

local results: { ResultEntry }
local outcome: RunOutcome
if payload.queueId ~= nil and payload.queueId ~= "" then
	results, outcome = EmbeddedRunner.runWorkStealing(script, payload)
else
	results, outcome = EmbeddedRunner.runEmbedded(script, payload, {
		hostElapsedSeconds = hostClock(...),
	})
end

return HttpService:JSONEncode(Envelope.task(results, outcome)), "[]"
