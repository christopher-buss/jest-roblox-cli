--!nonstrict
-- The spec fills the placeholder globals before the script runs.
const socketUrl = __MODULE__
const Protocol = __PROTOCOL_MODULE__

const function checkEqual(actual: unknown, expected: unknown, message: string)
	if actual ~= expected then
		error(`{message}: expected {tostring(expected)}, got {tostring(actual)}`, 0)
	end
end

const function attributes(values: { [string]: unknown }): (string) -> unknown
	return function(name: string): unknown
		return values[name]
	end
end

checkEqual(
	socketUrl(Protocol.studio, attributes({})),
	`ws://localhost:{tostring(Protocol.studio.defaultPort)}`,
	"an unset attribute dials the default port"
)
checkEqual(
	socketUrl(Protocol.studio, attributes({ [Protocol.studio.portAttribute] = 4123 })),
	"ws://localhost:4123",
	"the port attribute picks the port"
)
checkEqual(
	socketUrl(Protocol.studio, attributes({ [Protocol.studio.portAttribute] = "4123" })),
	`ws://localhost:{tostring(Protocol.studio.defaultPort)}`,
	"a non-number attribute falls back to the default"
)

print("ALL OK")
