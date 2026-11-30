import type { GameOutputEntry } from "../protocol/game-output.ts";
import { type ColorFunc, identity, type Styles } from "../terminal/palette.ts";

const MESSAGE_TYPE_WARNING = 2;
const MESSAGE_TYPE_ERROR = 3;

const LABEL_INDENT = " ".repeat(2);
const LINE_INDENT = " ".repeat(4);

export function formatGameOutputBlock(
	entries: ReadonlyArray<GameOutputEntry>,
	styles: Styles,
): Array<string> {
	if (entries.length === 0) {
		return [];
	}

	const paints = new Map<number, ColorFunc>([
		[MESSAGE_TYPE_ERROR, styles.status.fail],
		[MESSAGE_TYPE_WARNING, styles.status.pending],
	]);

	const lines = [`${LABEL_INDENT}${styles.dim("Game output:")}`];
	for (const entry of entries) {
		const paint = paints.get(entry.messageType) ?? identity;
		for (const line of entry.message.split("\n")) {
			lines.push(`${LINE_INDENT}${paint(line)}`);
		}
	}

	return lines;
}
