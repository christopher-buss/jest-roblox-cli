import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import * as path from "node:path";
import process from "node:process";
import { describe, it, vi } from "vitest";

import type { FileSystem } from "../file-system/file-system.ts";
import type { GapRecord } from "../gaps/gaps.ts";
import { readHostTimings, recordHostTimings } from "./host-timing.ts";

const ROOT = path.resolve("/repo");
const CACHE_DIRECTORY = path.join(ROOT, ".jest-roblox");
const CACHE = { cacheKey: "test", rootDirectory: ROOT };
const CACHE_PATH = path.join(CACHE_DIRECTORY, "test-host-timings.json");

interface FileRun {
	failed?: boolean;
	failureMessage?: string;
	hostMs?: number;
}

function fileResult(testFilePath: string, { failed = false, failureMessage }: FileRun) {
	return {
		failureMessage,
		numFailingTests: failed ? 1 : 0,
		numPassingTests: 1,
		numPendingTests: 0,
		testFilePath,
		testResults: [],
	};
}

function projectRun(files: Record<string, FileRun>): {
	entry: { jestOutput: string };
	gaps: GapRecord;
} {
	return {
		entry: {
			jestOutput: JSON.stringify({
				numFailedTests: 0,
				numPassedTests: 0,
				numPendingTests: 0,
				numTotalTests: 0,
				startTime: 0,
				success: false,
				testResults: Object.entries(files).map(([file, run]) => fileResult(file, run)),
			}),
		},
		gaps: {
			attributed: Object.entries(files).flatMap(([file, { hostMs }]) => {
				return hostMs === undefined ? [] : [{ file, gaps: {}, hostMs }];
			}),
			unattributed: {},
		},
	};
}

function record(fileSystem: FileSystem, ran: Record<string, Record<string, FileRun>>): void {
	recordHostTimings({
		...CACHE,
		fileSystem,
		includeMissingSamples: true,
		jobs: Object.keys(ran).map((displayName) => ({ displayName })),
		raws: Object.values(ran).map(projectRun),
	});
}

describe(readHostTimings, () => {
	it("should read no timings when the cache is missing", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();

		expect(readHostTimings({ ...CACHE, fileSystem })).toStrictEqual({});
	});

	it("should read no timings when the cache is not JSON", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem();
		volume.fromJSON({ [CACHE_PATH]: "{ torn" });

		expect(readHostTimings({ ...CACHE, fileSystem })).toStrictEqual({});
	});

	it("should skip entries that do not hold a duration and a failure", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem();
		volume.fromJSON({
			[CACHE_PATH]: JSON.stringify({
				projects: {
					client: {
						"ReplicatedStorage/a.spec": { durationMs: 12, failed: false },
						"ReplicatedStorage/b.spec": { durationMs: "slow", failed: false },
					},
				},
				version: 1,
			}),
		});

		expect(readHostTimings({ ...CACHE, fileSystem })).toStrictEqual({
			client: { "ReplicatedStorage/a.spec": { durationMs: 12, failed: false } },
		});
	});
});

describe(recordHostTimings, () => {
	it("should store each file's host time and whether it failed, by project", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();
		record(fileSystem, {
			client: { "C/no-time.spec": {} },
			server: {
				"S/broken.spec": { failureMessage: "Cannot require" },
				"S/fail.spec": { failed: true, hostMs: 8 },
				"S/pass.spec": { hostMs: 40 },
			},
		});

		expect(readHostTimings({ ...CACHE, fileSystem })).toStrictEqual({
			client: { "C/no-time.spec": { durationMs: 0, failed: false } },
			server: {
				"S/broken.spec": { durationMs: 0, failed: true },
				"S/fail.spec": { durationMs: 8, failed: true },
				"S/pass.spec": { durationMs: 40, failed: false },
			},
		});
	});

	it("should keep timings for different cache keys separate", ({ expect }) => {
		expect.assertions(2);

		const { fileSystem } = createMemoryFileSystem();
		record(fileSystem, { server: { "S/a.spec": { hostMs: 40 } } });
		const otherCache = { ...CACHE, cacheKey: "other", fileSystem };
		recordHostTimings({
			...otherCache,
			includeMissingSamples: true,
			jobs: [{ displayName: "server" }],
			raws: [projectRun({ "S/a.spec": { hostMs: 15 } })],
		});

		expect(readHostTimings({ ...CACHE, fileSystem })).toStrictEqual({
			server: { "S/a.spec": { durationMs: 40, failed: false } },
		});
		expect(readHostTimings(otherCache)).toStrictEqual({
			server: { "S/a.spec": { durationMs: 15, failed: false } },
		});
	});

	it("should take a file's time from its own entry, not its tests' entries", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();
		const run = projectRun({ "S/a.spec": { hostMs: 40 } });
		run.gaps.attributed.push({
			file: "S/a.spec",
			gaps: {},
			hostMs: 15,
			position: 1,
			test: "t",
		});
		recordHostTimings({
			...CACHE,
			fileSystem,
			includeMissingSamples: true,
			jobs: [{ displayName: "server" }],
			raws: [run],
		});

		expect(readHostTimings({ ...CACHE, fileSystem })).toStrictEqual({
			server: { "S/a.spec": { durationMs: 40, failed: false } },
		});
	});

	it("should store a file of a project with no gap record at 0 ms", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();
		recordHostTimings({
			...CACHE,
			fileSystem,
			includeMissingSamples: true,
			jobs: [{ displayName: "server" }],
			raws: [{ entry: projectRun({ "S/a.spec": { failed: true } }).entry }],
		});

		expect(readHostTimings({ ...CACHE, fileSystem })).toStrictEqual({
			server: { "S/a.spec": { durationMs: 0, failed: true } },
		});
	});

	it("should retain older measurements when recording only timed files", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();
		record(fileSystem, { server: { "prior.spec": { hostMs: 40 } } });
		const { entry, gaps } = projectRun({
			"new.spec": {},
			"prior.spec": {},
			"timed.spec": { hostMs: 0 },
		});
		recordHostTimings({
			...CACHE,
			fileSystem,
			includeMissingSamples: false,
			jobs: [{ displayName: "client" }, { displayName: "server" }],
			raws: [projectRun({ "no-clock.spec": {} }), { entry, hostTime: gaps }],
		});

		expect(readHostTimings({ ...CACHE, fileSystem })).toStrictEqual({
			client: {},
			server: {
				"prior.spec": { durationMs: 40, failed: false },
				"timed.spec": { durationMs: 0, failed: false },
			},
		});
	});

	it("should leave the cache absent when recording only timed files and none have samples", ({
		expect,
	}) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();
		recordHostTimings({
			...CACHE,
			fileSystem,
			includeMissingSamples: false,
			jobs: [{ displayName: "server" }],
			raws: [projectRun({ "no-clock.spec": {} })],
		});

		expect(fileSystem.existsSync(CACHE_PATH)).toBe(false);
	});

	it("should store nothing for a project with no Jest result or no reply", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();
		recordHostTimings({
			...CACHE,
			fileSystem,
			includeMissingSamples: true,
			jobs: [{ displayName: "server" }, { displayName: "client" }],
			raws: [{ entry: { jestOutput: "The host never ran project 0" } }, undefined],
		});

		expect(readHostTimings({ ...CACHE, fileSystem })).toStrictEqual({ server: {} });
	});

	it("should keep the entries of files the run did not run", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();
		record(fileSystem, {
			client: { "a.spec": { hostMs: 10 } },
			server: { "s.spec": { failed: true, hostMs: 5 } },
		});
		record(fileSystem, { client: { "b.spec": { failed: true, hostMs: 30 } } });

		expect(readHostTimings({ ...CACHE, fileSystem })).toStrictEqual({
			client: {
				"a.spec": { durationMs: 10, failed: false },
				"b.spec": { durationMs: 30, failed: true },
			},
			server: { "s.spec": { durationMs: 5, failed: true } },
		});
	});

	it("should replace a file's entry with the latest run", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();
		record(fileSystem, { client: { "a.spec": { failed: true, hostMs: 10 } } });
		record(fileSystem, { client: { "a.spec": { hostMs: 7 } } });

		expect(readHostTimings({ ...CACHE, fileSystem })).toStrictEqual({
			client: { "a.spec": { durationMs: 7, failed: false } },
		});
	});

	it("should never leave a torn cache behind another writer's half-written file", ({
		expect,
	}) => {
		expect.assertions(3);

		const { fileSystem, volume } = createMemoryFileSystem();
		const kill = vi.spyOn(process, "kill").mockReturnValue(true);
		const otherWriter = `${CACHE_PATH}.tmp.4321.0badf00d`;
		volume.fromJSON({ [otherWriter]: '{"projects":{"client":' });

		record(fileSystem, { client: { "a.spec": { hostMs: 10 } } });

		expect(JSON.parse(volume.readFileSync(CACHE_PATH, "utf8"))).toStrictEqual({
			projects: { client: { "a.spec": { durationMs: 10, failed: false } } },
			version: 1,
		});
		expect(volume.readFileSync(otherWriter, "utf8")).toBe('{"projects":{"client":');
		expect(kill).toHaveBeenCalledExactlyOnceWith(4321, 0);
	});

	it("should leave the cache as it was when it cannot be written", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem();
		volume.fromJSON({ [CACHE_DIRECTORY]: "a file where the folder goes" });

		record(fileSystem, { client: { "a.spec": { hostMs: 10 } } });

		expect(volume.readFileSync(CACHE_DIRECTORY, "utf8")).toBe("a file where the folder goes");
	});
});
