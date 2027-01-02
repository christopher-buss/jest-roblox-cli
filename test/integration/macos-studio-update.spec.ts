import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import * as fc from "fast-check";
import { EventEmitter } from "node:events";
import nodeProcess from "node:process";
import { assert, describe, it, vi } from "vitest";

import { followStudioUpdate } from "#src/backends/studio/hidden/macos-update.ts";

interface Scenario {
	readonly failedLists: ReadonlyArray<number>;
	readonly firstInstallerMs: number;
	readonly firstStartGapMs: number;
	readonly hasUpdate: boolean;
	readonly secondInstallerMs: number;
	readonly stopAtMs: number | undefined;
	readonly studioLifeMs: number | undefined;
	readonly studioStartGapMs: number;
}

interface FakeProcess {
	readonly command: string;
	readonly endMs: number;
	readonly pid: number;
	readonly startMs: number;
}

const SEEDS = [2761, 1, 2, 3];

const RUN_SCRIPT_FILE = "/work/.jest-roblox/studio-cli/bootstrap.server.luau";
const STUDIO = "/ci/Applications/RobloxStudio.app/Contents/MacOS/RobloxStudio";
const INSTALLER =
	"/ci/Temp/RobloxStudioInstaller.app/Contents/MacOS/RobloxStudioInstaller -channel live";
// cspell:ignore runscriptfile
const INTENT = `-launchIntentString {"runscriptfile":"${RUN_SCRIPT_FILE}"}`;
const OTHERS = [
	`1 1 1 S ${STUDIO} --task EditFile`,
	`2 1 2 S ${INSTALLER}`,
	`3 1 3 S /Applications/RobloxStudio.app/Contents/MacOS/RobloxStudio ${INTENT}`,
];
const SETTLED_MS = 25_000;
const STOP_LIMIT_MS = 5000;
const UPDATED_PID = 103;

class FakeMac {
	private readonly chain: Array<FakeProcess>;

	public readonly hidden: Array<number> = [];
	public readonly killed: Array<number> = [];
	public readonly scenario: Scenario;

	public exits = 0;
	public lists = 0;

	constructor(scenario: Scenario) {
		this.scenario = scenario;
		const secondStartMs = Date.now() + scenario.firstInstallerMs + scenario.firstStartGapMs;
		const studioStartMs =
			secondStartMs + scenario.secondInstallerMs + scenario.studioStartGapMs;
		const installer = `${INSTALLER} ${INTENT}`;
		this.chain = scenario.hasUpdate
			? [
					{
						command: installer,
						endMs: Date.now() + scenario.firstInstallerMs,
						pid: 101,
						startMs: Date.now(),
					},
					{
						command: installer,
						endMs: secondStartMs + scenario.secondInstallerMs,
						pid: 102,
						startMs: secondStartMs,
					},
					{
						command: `${STUDIO} -isInstallerLaunch true ${INTENT}`,
						endMs: studioStartMs + (scenario.studioLifeMs ?? Infinity),
						pid: UPDATED_PID,
						startMs: studioStartMs,
					},
				]
			: [];
	}

	public execFileSync(file: string, args: Array<string>): string {
		if (file === "/bin/ps") {
			this.lists += 1;
			assert(!this.scenario.failedLists.includes(this.lists), "ps timed out");
			const own = this.runningOrLater()
				.filter(({ startMs }) => startMs <= Date.now())
				.map(({ command, pid }) => `${pid} 1 ${pid} S ${command}`);
			return [...OTHERS, ...own].join("\n");
		}

		this.stop(Number(args.at(-1)));
		return "";
	}

	public runningOrLater(): Array<FakeProcess> {
		return this.chain.filter(({ endMs }) => endMs > Date.now());
	}

	public stop(pid: number): void {
		this.killed.push(pid);
		const index = this.chain.findIndex((entry) => entry.pid === pid);
		this.chain.splice(index === -1 ? this.chain.length : index);
	}
}

const gapMs = fc.integer({ max: 900, min: 0 });

const updates = fc.record({
	firstInstallerMs: fc.integer({ max: 3000, min: 1 }),
	firstStartGapMs: gapMs,
	hasUpdate: fc.integer({ max: 3, min: 0 }).map((roll) => roll > 0),
	secondInstallerMs: fc.integer({ max: 8000, min: 1 }),
	studioLifeMs: fc.option(fc.integer({ max: 8000, min: 3000 }), { nil: undefined }),
	studioStartGapMs: gapMs,
});

const scenarios: fc.Arbitrary<Scenario> = updates.chain((update) => {
	const secondStartMs = update.firstInstallerMs + update.firstStartGapMs;
	const studioStartMs = secondStartMs + update.secondInstallerMs + update.studioStartGapMs;
	const listAtStudioStart = Math.ceil(studioStartMs / 1000) + 1;
	const events = fc.record({
		failedLists: fc.uniqueArray(
			fc.oneof(
				fc.integer({ max: 20, min: 2 }),
				fc.integer({ max: listAtStudioStart + 3, min: listAtStudioStart }),
			),
			{ maxLength: 2 },
		),
		stopAtMs: fc.option(
			fc.oneof(
				fc.integer({ max: 20_000, min: 0 }),
				fc.integer({ max: secondStartMs, min: update.firstInstallerMs }),
				fc.integer({ max: studioStartMs, min: studioStartMs - update.studioStartGapMs }),
			),
			{ freq: 2, nil: undefined },
		),
	});
	return events.map((event) => {
		return { ...update, ...event };
	});
});

async function runScenarioAsync(mac: FakeMac): Promise<void> {
	const { stopAtMs } = mac.scenario;
	const { fileSystem } = createMemoryFileSystem();
	const firstExit = new EventEmitter<{ exit: [] }>();
	const studio = followStudioUpdate(
		{
			kill: async () => {},
			killOnLockRelease: () => {},
			onError: () => {},
			onExit: (listener) => {
				firstExit.on("exit", listener);
			},
		},
		{
			args: ["--runScriptFile", RUN_SCRIPT_FILE],
			childProcess: fromAny({
				execFileSync: (file: string, args: Array<string>) => mac.execFileSync(file, args),
			}),
			fileSystem,
			hideStudio: (pid) => {
				mac.hidden.push(pid);
			},
			killStudio: (pid) => {
				mac.stop(pid);
			},
			placeFile: "/work/place.rbxl",
			runScriptFile: RUN_SCRIPT_FILE,
			studioPath: STUDIO,
		},
	);
	studio.onExit(() => {
		mac.exits += 1;
	});
	firstExit.emit("exit");
	if (stopAtMs === undefined) {
		vi.advanceTimersByTime(SETTLED_MS);
		return;
	}

	vi.advanceTimersByTime(stopAtMs);
	let left: Array<FakeProcess> | undefined;
	async function stopAsync(): Promise<void> {
		await studio.kill();
		left = mac.runningOrLater();
	}

	void stopAsync();
	await vi.advanceTimersByTimeAsync(STOP_LIMIT_MS);

	assert.deepStrictEqual(left, [], "it left a process of the run");

	const { lists } = mac;
	vi.advanceTimersByTime(SETTLED_MS);

	assert.strictEqual(mac.lists, lists, "it looked for processes after the stop");
}

function check(mac: FakeMac): void {
	const { hasUpdate, stopAtMs, studioLifeMs } = mac.scenario;

	assert.deepStrictEqual(
		mac.killed.filter((pid) => pid <= OTHERS.length),
		[],
		"it stopped a process of another run",
	);
	assert.isAtMost(mac.hidden.length, 1);

	if (stopAtMs !== undefined) {
		return;
	}

	assert.deepStrictEqual(mac.killed, []);
	assert.deepStrictEqual(mac.hidden, hasUpdate ? [UPDATED_PID] : []);
	assert.strictEqual(mac.exits, hasUpdate && studioLifeMs !== undefined ? 1 : 0);
}

describe(followStudioUpdate, () => {
	it.for(SEEDS)(
		"should follow one update and leave no process after a stop (seed %i)",
		async (seed, { expect, onTestFinished }) => {
			expect.assertions(1);

			vi.spyOn(nodeProcess.stderr, "write").mockReturnValue(true);
			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
			onTestFinished(() => {
				vi.useRealTimers();
			});

			await expect(
				fc.assert(
					fc.property(scenarios, async (scenario) => {
						const mac = new FakeMac(scenario);
						await runScenarioAsync(mac);
						check(mac);
					}),
					{ numRuns: 150, seed },
				),
			).resolves.toBeUndefined();
		},
	);
});
