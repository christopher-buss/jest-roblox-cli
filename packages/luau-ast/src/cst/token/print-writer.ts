import type { CstPosition } from "../print.ts";
import { wouldJoin } from "./join.ts";

export interface PrintWriter {
	code: () => string;
	follow: (text: string | undefined) => void;
	position: () => CstPosition;
	separate: (next: string) => void;
	space: (text: string) => void;
	write: (text: string) => void;
}

interface Output {
	append: (text: string) => void;
	code: () => string;
	position: () => CstPosition;
}

export function createPrintWriter(): PrintWriter {
	const { append, code, position } = createOutput();
	let previous: string | undefined;

	function space(text: string): void {
		append(text);
		previous = text === "" ? previous : undefined;
	}

	function separate(next: string): void {
		if (previous === undefined || next === "") {
			return;
		}

		append(wouldJoin(previous, next) ? " " : "");
		previous = undefined;
	}

	return {
		code,
		follow: (text) => {
			previous = text;
		},
		position,
		separate,
		space,
		write: (text) => {
			separate(text);
			append(text);
			previous = text === "" ? previous : text;
		},
	};
}

function createOutput(): Output {
	let code = "";
	let line = 1;
	let column = 0;

	return {
		append: (text) => {
			code += text;
			let lastNewline = -1;
			for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) {
				line += 1;
				lastNewline = at;
			}

			column = lastNewline === -1 ? column + text.length : text.length - lastNewline - 1;
		},
		code: () => code,
		position: () => ({ column, line }),
	};
}
