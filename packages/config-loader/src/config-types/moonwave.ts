export interface MoonwaveField {
	readonly key: string;
	readonly path: string;
	readonly type: string;
}

export interface MoonwaveType {
	readonly name: string;
	readonly describe: (path: string) => string;
	readonly fields: ReadonlyArray<MoonwaveField>;
	readonly type: string;
	readonly within: string;
}

export interface DefineConfigBlock {
	readonly accepted: string;
	readonly takesList: boolean;
	readonly within: string;
}

const WHITESPACE = /\s+/;

const PARAGRAPH_BREAK = /\n\s*\n/;

export function renderMoonwaveBlock(
	tags: ReadonlyArray<string>,
	description: string,
): Array<string> {
	const paragraphs = description.trim().split(PARAGRAPH_BREAK);
	return [
		"--[=[",
		...tags.map((tag) => `\t${tag}`),
		...paragraphs.flatMap((paragraph) => ["", `\t${oneLine(paragraph)}`]),
		"]=]",
	];
}

export function renderMoonwaveType({
	name,
	describe,
	fields,
	type,
	within,
}: MoonwaveType): Array<string> {
	const withinTag = `@within ${within}`;
	if (fields.length === 0) {
		return renderMoonwaveBlock(
			[`@type ${name} ${oneLineType(type)}`, withinTag],
			describe(name),
		);
	}

	const fieldLines = fields.map(({ key, path, type: fieldType }) => {
		return `.${key} ${oneLineType(fieldType)} -- ${oneLine(describe(path))}`;
	});
	return renderMoonwaveBlock([`@interface ${name}`, withinTag, ...fieldLines], describe(name));
}

export function renderDefineConfigBlock({
	accepted,
	takesList,
	within,
}: DefineConfigBlock): Array<string> {
	const config = takesList ? "A config, or a list of configs." : "A config.";
	return renderMoonwaveBlock(
		[
			"@function defineConfig",
			`@within ${within}`,
			`@param config ${accepted} -- ${config}`,
			`@return ${accepted} -- The same value, unchanged.`,
		],
		"Types a config file's settings and returns them unchanged.",
	);
}

function oneLine(text: string): string {
	return text.trim().split(WHITESPACE).join(" ");
}

function oneLineType(type: string): string {
	return oneLine(type).replaceAll(", }", " }");
}
