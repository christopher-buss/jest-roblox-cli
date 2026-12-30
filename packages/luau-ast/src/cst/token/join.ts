const DIGIT_0 = 0x30;
const DIGIT_9 = 0x39;
const DOT = 0x2e;
const EQUALS = 0x3d;
const GREATER = 0x3e;
const LOWER_A = 0x61;
const LOWER_Z = 0x7a;
const MINUS = 0x2d;
const OPEN_BRACE = 0x7b;
const OPEN_BRACKET = 0x5b;
const UNDERSCORE = 0x5f;
const UPPER_A = 0x41;
const UPPER_Z = 0x5a;

const OPEN_NUMBER = /(?<!\w|(?<!\w)\d[\d._]*e[+-])\d[\d._]*$/iu;

export const INTERPOLATION_OPEN = "`{";

/**
 * Whether two token or trivia texts lex differently when nothing is between
 * them, so a printer must put a space there.
 *
 * @param previous - The text printed last.
 * @param next - The text to print after it.
 * @returns Whether the texts need a separator.
 */
export function wouldJoin(previous: string, next: string): boolean {
	const last = previous.charCodeAt(previous.length - 1);
	const first = next.charCodeAt(0);
	if (isWordCharacter(last)) {
		return (
			isWordCharacter(first) ||
			(first === DOT && isNumberCharacter(last) && OPEN_NUMBER.test(previous))
		);
	}

	switch (last) {
		case DOT: {
			return wouldJoinAfterDot(previous, first);
		}
		case GREATER: {
			return first === EQUALS;
		}
		case MINUS: {
			return first === MINUS;
		}
		case OPEN_BRACE: {
			return first === OPEN_BRACE && previous === INTERPOLATION_OPEN;
		}
		case OPEN_BRACKET: {
			return first === OPEN_BRACKET;
		}
		default: {
			return false;
		}
	}
}

function isNumberCharacter(code: number): boolean {
	return (code >= DIGIT_0 && code <= DIGIT_9) || code === UNDERSCORE;
}

function isWordCharacter(code: number): boolean {
	return (
		(code >= LOWER_A && code <= LOWER_Z) ||
		(code >= UPPER_A && code <= UPPER_Z) ||
		isNumberCharacter(code)
	);
}

function wouldJoinAfterDot(previous: string, first: number): boolean {
	if (first === DOT) {
		const isConcat = previous.endsWith("..") && !previous.endsWith("...");
		return isConcat || OPEN_NUMBER.test(previous);
	}

	return isWordCharacter(first) && OPEN_NUMBER.test(previous);
}
