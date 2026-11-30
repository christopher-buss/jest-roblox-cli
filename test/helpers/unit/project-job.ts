import { fromAny } from "@total-typescript/shoehorn";

import type { Except } from "type-fest";

import type { ConfiguredJob } from "#src/executor/executor-types.ts";

export function projectJob(
	job: Except<ConfiguredJob, "argv"> & Partial<Pick<ConfiguredJob, "argv">>,
): ConfiguredJob {
	return { ...job, argv: job.argv ?? fromAny({ ...job.config }) };
}
