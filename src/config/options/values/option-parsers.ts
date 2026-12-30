import { STUDIO_HOST_MODES } from "../../../studio-host/protocol.ts";
import type { BackendName, CoverageReporter, StudioHostMode } from "../../config-types.ts";
import { FORMATTER_NAMES, type FormatterName } from "../../formatters/formatter-selection.ts";
import type { ParallelCount } from "../../resolved/resolved-config.ts";
import {
	BACKENDS,
	COVERAGE_REPORTERS,
	isCoverageReporter,
	isValidBackend,
} from "./option-values.ts";

const INTEGER_LIKE_PATTERN = /^-?\d+$/;

export const BARE_FLAG_VALUE = "auto";

export function parsePositiveInteger(flag: string): (raw: string) => number {
	return (raw) => {
		const parsed = Number(raw);
		if (!INTEGER_LIKE_PATTERN.test(raw) || parsed < 1) {
			throw new Error(`Invalid --${flag} value "${raw}". Must be a positive integer.`);
		}

		return parsed;
	};
}

export function parseBackend(raw: string): BackendName {
	if (!isValidBackend(raw)) {
		throw new Error(`Invalid backend "${raw}". Must be one of: ${BACKENDS.join(", ")}`);
	}

	return raw;
}

export function parseStudioHost(raw: string): StudioHostMode {
	const mode = STUDIO_HOST_MODES.find((candidate) => candidate === raw);
	if (mode === undefined) {
		throw new Error(
			`Invalid studioHost "${raw}". Must be one of: ${STUDIO_HOST_MODES.join(", ")}`,
		);
	}

	return mode;
}

export function parseCoverageReporters(values: Array<string>): Array<CoverageReporter> {
	const reporters = values.filter(isCoverageReporter);
	if (reporters.length !== values.length) {
		const unknown = values.filter((value) => !isCoverageReporter(value));
		throw new Error(
			`Invalid coverage reporter "${unknown.join('", "')}". Must be one of: ${COVERAGE_REPORTERS.join(", ")}`,
		);
	}

	return reporters;
}

export function isCountValue(next: string): boolean {
	return next === BARE_FLAG_VALUE || INTEGER_LIKE_PATTERN.test(next);
}

export function parseParallel(raw: string): ParallelCount {
	if (raw === BARE_FLAG_VALUE) {
		return "auto";
	}

	const parsed = Number(raw);
	if (!INTEGER_LIKE_PATTERN.test(raw) || parsed < 1) {
		throw new Error(`Invalid --parallel value "${raw}". Must be a positive integer or "auto".`);
	}

	return parsed;
}

export function parseVmParallel(raw: string): ParallelCount {
	if (raw === BARE_FLAG_VALUE) {
		return "auto";
	}

	const parsed = Number.parseInt(raw, 10);
	if (Number.isNaN(parsed) || parsed < 1) {
		throw new Error(
			`Invalid --experimental-vm-parallel value "${raw}". Must be a positive integer.`,
		);
	}

	return parsed;
}

export function parseFormatterNames(values: Array<string>): Array<FormatterName> {
	const names = values.filter(isFormatterName);
	if (names.length !== values.length) {
		const unknown = values.filter((value) => !isFormatterName(value));
		throw new Error(
			`Invalid formatter "${unknown.join('", "')}". Must be one of: ${FORMATTER_NAMES.join(", ")}`,
		);
	}

	return names;
}

function isFormatterName(value: string): value is FormatterName {
	return (FORMATTER_NAMES as ReadonlyArray<string>).includes(value);
}
