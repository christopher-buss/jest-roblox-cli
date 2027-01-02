import type { AdmissionWaitObserver, AdmissionWaitReason } from "@bedrock-rbx/ocale";

const WAIT_REASONS: Record<AdmissionWaitReason, string> = {
	"operation-capacity": "operation capacity",
	"operation-queue": "operation queue",
	"reported-budget": "rate limit",
	"retry-delay": "retry delay",
};

/**
 * Announce each admission wait as it starts. Create one observer per upload.
 * The total includes the durations the SDK has scheduled so far.
 *
 * @param announce - Writes a complete progress line.
 * @returns An observer that tracks the wait count and cumulative duration.
 */
export function createUploadWaitObserver(
	announce: (message: string) => void,
): AdmissionWaitObserver {
	let waitCount = 0;
	let totalMs = 0;
	return ({ durationMs, phase, reason }) => {
		if (phase !== "started") {
			return;
		}

		waitCount += 1;
		totalMs += durationMs ?? 0;
		const duration = durationMs === undefined ? "" : ` ${formatWait(durationMs)}`;
		announce(
			`Open Cloud ${WAIT_REASONS[reason]}, waiting${duration} (wait ${String(waitCount)}, ${formatWait(totalMs)} total)`,
		);
	};
}

function formatWait(milliseconds: number): string {
	const seconds = Math.ceil(milliseconds / 1000);
	const minutes = Math.floor(seconds / 60);
	return minutes === 0 ? `${String(seconds)}s` : `${String(minutes)}m ${String(seconds % 60)}s`;
}
