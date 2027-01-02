import type { Except } from "type-fest";

import type { Backend } from "../../backends/dispatch-request.ts";
import type { EmptyRunPolicy } from "../../discovery/test-plan.ts";
import type { RunProgress } from "../../progress/run-progress.ts";
import type { RunResult } from "../../results/run-result-types.ts";
import type { TimingCollector } from "../../timing/orchestration-collector.ts";
import type {
	TypecheckGroupEntry,
	TypecheckPassOutcome,
} from "../../typecheck/typecheck-groups.ts";
import { assertTypecheckAvailable, recordTypecheckPass } from "../../typecheck/typecheck-groups.ts";
import { VERSION } from "../../version.ts";
import { emitRunHeader, type RunHeaderInput } from "./run-header.ts";

export interface RunRefusal {
	refused: RunResult;
}

export interface RunUnits {
	header: Except<RunHeaderInput, "collectCoverage" | "progress" | "version">;
}

export interface StagedInputs {
	collectsCoverage: boolean;
}

export interface TestSelection {
	emptiness?: EmptyRunPolicy | undefined;
	runtimeJobCount: number;
	typeTestEntries: ReadonlyArray<TypecheckGroupEntry>;
}

export interface TypecheckPass {
	outcome: TypecheckPassOutcome;
}

export interface LayoutTypes {
	dispatched: unknown;
	selection: TestSelection;
	staged: unknown;
	typecheck: TypecheckPass;
	units: RunUnits;
}

export interface FinishedRun<T extends LayoutTypes> {
	dispatched: T["dispatched"];
	selection: T["selection"];
	staged: T["staged"];
	typecheck: T["typecheck"];
	units: T["units"];
}

export interface RunLayout<T extends LayoutTypes> {
	buildResult(run: FinishedRun<T>): Promise<RunResult> | RunResult;
	dispatchAsync(input: {
		backend: Backend;
		selection: T["selection"];
		staged: T["staged"];
	}): Promise<T["dispatched"]>;
	noRuntime(selection: T["selection"]): Pick<FinishedRun<T>, "dispatched" | "staged">;
	openBackend(units: T["units"]): Backend | Promise<Backend>;
	resolveUnitsAsync(): Promise<RunRefusal | T["units"]>;
	selectTests(
		units: T["units"],
	): Promise<RunRefusal | T["selection"]> | RunRefusal | T["selection"];
	stageAsync(input: {
		backend: Backend;
		selection: T["selection"];
	}): Promise<StagedInputs & T["staged"]>;
	typecheckAsync(selection: T["selection"]): Promise<T["typecheck"]>;
}

export async function runPipelineAsync<T extends LayoutTypes>(
	layout: RunLayout<T>,
	{ progress, timing }: { progress: RunProgress; timing: TimingCollector },
): Promise<RunResult> {
	const units = await layout.resolveUnitsAsync();
	if (isRefusal(units)) {
		return units.refused;
	}

	const selection = await layout.selectTests(units);
	if (isRefusal(selection)) {
		return selection.refused;
	}

	assertTypecheckAvailable(selection.typeTestEntries);

	if (selection.emptiness !== undefined) {
		return { coverageMs: 0, projectResults: [], stagingMs: 0, ...selection.emptiness };
	}

	if (selection.runtimeJobCount === 0) {
		const typecheck = await layout.typecheckAsync(selection);
		recordTypecheckPass(timing, typecheck.outcome);
		return layout.buildResult({ ...layout.noRuntime(selection), selection, typecheck, units });
	}

	return layout.buildResult(
		await runOnBackendAsync({ layout, progress, selection, timing, units }),
	);
}

async function runOnBackendAsync<T extends LayoutTypes>({
	layout,
	progress,
	selection,
	timing,
	units,
}: {
	layout: RunLayout<T>;
	progress: RunProgress;
	selection: T["selection"];
	timing: TimingCollector;
	units: T["units"];
}): Promise<FinishedRun<T>> {
	const backend = await timing.profileAsync("resolveBackend", async () => {
		return layout.openBackend(units);
	});
	try {
		const staged = await layout.stageAsync({ backend, selection });
		emitRunHeader({
			...units.header,
			collectCoverage: staged.collectsCoverage,
			progress,
			version: VERSION,
		});
		const [dispatched, typecheck] = await Promise.all([
			layout.dispatchAsync({ backend, selection, staged }),
			layout.typecheckAsync(selection),
		]);
		recordTypecheckPass(timing, typecheck.outcome);
		return { dispatched, selection, staged, typecheck, units };
	} finally {
		await backend.closeAsync?.();
	}
}

function isRefusal(value: object): value is RunRefusal {
	return "refused" in value;
}
