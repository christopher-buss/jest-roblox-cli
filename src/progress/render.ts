import type { Styles } from "../terminal/palette.ts";
import { STAGE_IDS, STAGE_LABELS, type StageId } from "./stages.ts";

export type StageState = "active" | "done" | "unfinished";

export interface StageView {
	id: StageId;
	detail: string | undefined;
	elapsedMs: number;
	state: StageState;
}

export interface StageRenderOptions {
	frame: string | undefined;
	styles: Styles;
}

const LABEL_WIDTH = Math.max(...STAGE_IDS.map((id) => STAGE_LABELS[id].length));
const MILLISECONDS_PER_SECOND = 1000;

export function formatStage(view: StageView, { frame, styles }: StageRenderOptions): string {
	const label = STAGE_LABELS[view.id].padEnd(LABEL_WIDTH);
	const trailing = [view.detail, elapsedFor(view, frame)]
		.filter((part) => part !== undefined)
		.map((part) => styles.dim(part))
		.join("  ");
	return ` ${markerFor(view.state, { frame, styles })} ${label}  ${trailing}`.trimEnd();
}

function formatElapsed(elapsedMs: number): string {
	if (elapsedMs < MILLISECONDS_PER_SECOND) {
		return `${elapsedMs.toFixed(0)}ms`;
	}

	return `${(elapsedMs / MILLISECONDS_PER_SECOND).toFixed(1)}s`;
}

function elapsedFor(view: StageView, frame: string | undefined): string | undefined {
	if (view.state === "done" || (frame !== undefined && view.state === "active")) {
		return formatElapsed(view.elapsedMs);
	}

	return undefined;
}

function markerFor(state: StageState, { frame, styles }: StageRenderOptions): string {
	if (state === "done") {
		return styles.status.pass("✓");
	}

	if (state === "unfinished") {
		return styles.dim("·");
	}

	return frame === undefined ? styles.dim("→") : styles.status.pending(frame);
}
