import type { UnitTypecheckResult } from "../../results/run-result-types.ts";
import type { RunTypecheck } from "../../typecheck/runner.ts";
import type {
	TypecheckGroupEntry,
	TypecheckPassOutcome,
} from "../../typecheck/typecheck-groups.ts";
import { runPolicyTypecheckPassAsync } from "../../typecheck/typecheck-groups.ts";
import { mergeResults } from "../../types/jest-result-merge.ts";
import type { JestResult } from "../../types/jest-result-types.ts";
import type { WorkspaceProjectResult } from "../coverage/coverage-attach.ts";
import type { PackageTypecheck } from "./test-selection.ts";

export interface WorkspaceRunnerOutput {
	bailedPackages: Array<string>;
	coverageMs: number;
	results: Array<WorkspaceProjectResult>;
	stagingMs: number;
	typecheckResult?: JestResult | undefined;
	typecheckUnits?: Array<UnitTypecheckResult> | undefined;
}

export interface WorkspaceTypecheckPass {
	byPackage: Map<string, JestResult>;
	outcome: TypecheckPassOutcome;
}

export async function runWorkspaceTypecheckPassAsync({
	runTypecheck,
	typecheckByDirectory,
	typeTestEntries: entries,
}: {
	readonly runTypecheck: RunTypecheck;
	readonly typecheckByDirectory: Map<string, PackageTypecheck>;
	readonly typeTestEntries: Array<TypecheckGroupEntry>;
}): Promise<WorkspaceTypecheckPass> {
	const byPackage = new Map<string, JestResult>();
	const outcome = await runPolicyTypecheckPassAsync({
		entries,
		finishGroup: (raw, policy: PackageTypecheck) => {
			const stamped = composePackageIdentity(raw, policy.pkg);
			byPackage.set(policy.pkg, mergeResults(stamped, byPackage.get(policy.pkg)));
			return stamped;
		},
		policyByDirectory: typecheckByDirectory,
		runTypecheck,
	});
	return { byPackage, outcome };
}

function composePackageIdentity(result: JestResult, packageName: string): JestResult {
	return {
		...result,
		testResults: result.testResults.map((file) => {
			return { ...file, testFilePath: `${packageName}/${file.testFilePath}` };
		}),
	};
}
