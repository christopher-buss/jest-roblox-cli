import path from "node:path";

import { createConfig } from "../../dependency-cruiser.shared.ts";

const ROOT = "packages/roblox-runner";
const SOURCE = `${ROOT}/src`;
const ADAPTERS = `^${SOURCE}/(?:memory-store/(?:flush|progress-map|sorted-map-inbox)|messaging-publish|open-cloud/(?:client-options|fetch)|poll/task-reads|submit/capacity-submit-client|upload/(?:cloud-uploads|file-system)|work-queue/(?:reader|shared|writer))[.]ts$`;
const CORE = `^${SOURCE}/(?:open-cloud/credentials|poll/(?:diagnosis|execution-timeout|infrastructure-evidence|task-stall-error)|runner-types|submit/(?:budget|diagnosis|task-quota-error|task-submit-error)|task-envelope|upload/place-identity-guard)[.]ts$`;
const ORCHESTRATION = `^${SOURCE}/(?:index|memory-store/janitor|ocale-runner|submit/task-submission|task-pool)[.]ts$`;

export default createConfig({
	fileSystemSeam: `${SOURCE}/upload/file-system.ts`,
	projectRoot: ROOT,
	rules: [
		{
			name: "adapters-do-not-import-orchestration",
			from: {
				path: ADAPTERS,
			},
			severity: "error",
			to: {
				path: ORCHESTRATION,
			},
		},
		{
			name: "core-does-not-import-adapters-or-orchestration",
			from: {
				path: CORE,
			},
			severity: "error",
			to: {
				dependencyTypesNot: ["type-only"],
				path: `${ADAPTERS}|${ORCHESTRATION}`,
			},
		},
		{
			name: "production-imports-implementation-not-barrel",
			from: {
				path: `^${SOURCE}/`,
				pathNot: "[.]spec(?:-d)?[.]ts$",
			},
			severity: "error",
			to: {
				path: `^${SOURCE}/index[.]ts$`,
			},
		},
	],
	sourceRoots: [SOURCE],
	testRoot: `${ROOT}/test`,
	tsConfig: path.join(import.meta.dirname, "tsconfig.json"),
});
