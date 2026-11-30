const CONFIG_PLACEHOLDER = /\[(=*)\[__CONFIG_JSON__\]\1\]/;

export function luauLongString(content: string): string {
	let level = 1;
	while (content.includes(`]${"=".repeat(level)}]`)) {
		level += 1;
	}

	const equals = "=".repeat(level);
	return `[${equals}[${content}]${equals}]`;
}

export function embedConfigJson(template: string, json: string): string {
	return template.replace(CONFIG_PLACEHOLDER, () => luauLongString(json));
}
