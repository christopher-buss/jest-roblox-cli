interface Property {
	readonly key: string;
	readonly optional: boolean;
	readonly value: JSONValue;
}

const SEQUENCE_PARTS = ["prefix", "optionals", "variadic", "postfix"] as const;

export function present(node: JSONValue | undefined): Array<JSONValue> {
	return [node].filter((entry) => entry !== undefined);
}

export function list(node: JSONValue | undefined): ReadonlyArray<JSONValue> {
	return Array.isArray(node) ? node : present(node);
}

export function isRecord(node: JSONValue | undefined): node is JSONObject {
	// Stryker disable next-line ConditionalExpression: arktype writes null only as a unit's value, which no caller passes here
	return typeof node === "object" && node !== null && !Array.isArray(node);
}

export function propertiesOf(node: JSONObject): Array<Property> {
	return [...readProperties(node["required"], false), ...readProperties(node["optional"], true)];
}

export function elementsOf(sequence: JSONValue | undefined): ReadonlyArray<JSONValue> {
	if (!isRecord(sequence) || SEQUENCE_PARTS.every((part) => !(part in sequence))) {
		return present(sequence);
	}

	return SEQUENCE_PARTS.flatMap((part) => list(sequence[part]));
}

function readProperties(entries: JSONValue | undefined, optional: boolean): Array<Property> {
	return list(entries)
		.filter(isRecord)
		.flatMap((entry) => {
			const names = [entry["key"]].filter((name) => typeof name === "string");
			return names.flatMap((name) => {
				return present(entry["value"]).map((value) => {
					return { key: name, optional, value };
				});
			});
		});
}
