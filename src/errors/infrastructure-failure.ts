import { TaskQuotaError, TaskStallError } from "@isentinel/roblox-runner";

export const INFRASTRUCTURE_EXIT_CODE = 3;

export type InfrastructureFailure = MissingGapRecordError | TaskQuotaError | TaskStallError;

export class MissingGapRecordError extends Error {}

export function isInfrastructureFailure(err: unknown): err is InfrastructureFailure {
	return (
		err instanceof TaskStallError ||
		err instanceof TaskQuotaError ||
		err instanceof MissingGapRecordError
	);
}
