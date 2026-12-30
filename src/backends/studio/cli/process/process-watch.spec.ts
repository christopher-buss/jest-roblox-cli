import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromPartial } from "@total-typescript/shoehorn";

import { EventEmitter } from "node:events";
import * as path from "node:path";
import { describe, it, vi } from "vitest";

import {
	OUTPUT_FILE,
	STUDIO_LOG,
	STUDIO_LOGS,
	useFakeTimeouts,
} from "#test/helpers/unit/studio-cli-logs.ts";
import { startProcessWatch } from "./process-watch.ts";

function processWatch({ reportsStudioExit = true } = {}) {
	const { fileSystem, volume } = createMemoryFileSystem();
	const onExpired = vi.fn<(error: Error) => void>();
	const onUpdateExit = vi.fn<(version: string | undefined) => void>();
	const warn = vi.fn<(line: string) => void>();
	const exits = new EventEmitter<{ all: []; studio: [] }>();
	const watch = startProcessWatch({
		child: fromPartial({
			onError: vi.fn<(listener: (error: Error) => void) => void>(),
			onExit: (listener: () => void) => {
				exits.on("all", listener);
			},
			...(reportsStudioExit
				? {
						onStudioExit: (listener: () => void) => {
							exits.on("studio", listener);
						},
					}
				: {}),
		}),
		fileSystem,
		onExpired,
		onUpdateExit,
		outputFile: OUTPUT_FILE,
		studioLog: STUDIO_LOG,
		warn,
	});
	return { exits, onExpired, onUpdateExit, volume, warn, watch };
}

function expiredMessage(onExpired: ReturnType<typeof processWatch>["onExpired"]): string {
	return onExpired.mock.calls[0]![0].message;
}

function writeOwnLog(
	volume: ReturnType<typeof processWatch>["volume"],
	lines: Array<string>,
): void {
	volume.mkdirSync(STUDIO_LOGS, { recursive: true });
	volume.writeFileSync(
		path.join(STUDIO_LOGS, "0.750_Studio_A1_last.log"),
		[`--runScriptFile ${STUDIO_LOG.runScriptFile}`, ...lines].join("\n"),
	);
}

const UPDATE_LOG = [
	"[FLog::StartupUpdateUtils] interruptWithApplicationUpdateIfAvailable - Application is currently at version 0.750.0.7502041 and channel production. Latest version 0.751.0.7511587 with guid version-9b2d1d8c74404035",
	"[FLog::Output] About to exit application due to update.",
];

describe(startProcessWatch, () => {
	it("should quote Studio's log when Studio exits and no result follows", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(3);

		useFakeTimeouts(onTestFinished);
		const { exits, onExpired, volume, warn } = processWatch();
		volume.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
		volume.writeFileSync(OUTPUT_FILE, "studio-cli: failed to open result socket: full\n");
		exits.emit("studio");
		vi.advanceTimersByTime(1999);

		expect(onExpired).not.toHaveBeenCalled();

		vi.advanceTimersByTime(1);

		expect(expiredMessage(onExpired)).toBe(
			[
				"studio-cli: Studio exited before it sent a result.",
				`  Studio log: ${OUTPUT_FILE}`,
				"  Last lines Studio logged:",
				"    studio-cli: failed to open result socket: full",
			].join("\n"),
		);
		expect(warn).not.toHaveBeenCalled();
	});

	it("should fail once when Studio and then the launch both end", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		useFakeTimeouts(onTestFinished);
		const { exits, onExpired } = processWatch();
		exits.emit("studio");
		exits.emit("all");
		vi.runAllTimers();

		expect(onExpired).toHaveBeenCalledOnce();
	});

	it("should name a plain exit when the launch ends with no Studio exit report", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		useFakeTimeouts(onTestFinished);
		const { exits, onExpired } = processWatch();
		exits.emit("all");
		vi.runAllTimers();

		expect(expiredMessage(onExpired)).toMatch(
			/^studio-cli: Studio exited before it sent a result\./u,
		);
	});

	it("should keep waiting when Studio exits to install an update", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(3);

		useFakeTimeouts(onTestFinished);
		const { exits, onExpired, onUpdateExit, volume, warn } = processWatch();
		writeOwnLog(volume, UPDATE_LOG);
		exits.emit("studio");
		vi.runAllTimers();

		expect(onExpired).not.toHaveBeenCalled();
		expect(onUpdateExit).toHaveBeenCalledExactlyOnceWith("0.751.0.7511587");
		expect(warn).toHaveBeenCalledExactlyOnceWith(
			"studio-cli: Studio exited to install version 0.751.0.7511587; waiting for the updated Studio to run the tests.\n",
		);
	});

	it("should name an update without its version when the log omits it", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		useFakeTimeouts(onTestFinished);
		const { exits, volume, warn } = processWatch();
		writeOwnLog(volume, [UPDATE_LOG[1]!]);
		exits.emit("studio");

		expect(warn).toHaveBeenCalledExactlyOnceWith(
			"studio-cli: Studio exited to install an update; waiting for the updated Studio to run the tests.\n",
		);
	});

	it("should fail with the update headline when nothing launched sends a result", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		useFakeTimeouts(onTestFinished);
		const { exits, onExpired, volume } = processWatch();
		writeOwnLog(volume, UPDATE_LOG);
		exits.emit("studio");
		exits.emit("all");
		vi.advanceTimersByTime(1999);

		expect(onExpired).not.toHaveBeenCalled();

		vi.advanceTimersByTime(1);

		expect(expiredMessage(onExpired)).toStartWith(
			"studio-cli: Studio exited to install an update, and no updated Studio sent a result.",
		);
	});

	it("should fail after the grace when a launch that cannot keep the installer exits to update", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(4);

		useFakeTimeouts(onTestFinished);
		const { exits, onExpired, onUpdateExit, volume, warn } = processWatch({
			reportsStudioExit: false,
		});
		writeOwnLog(volume, UPDATE_LOG);
		exits.emit("all");
		vi.advanceTimersByTime(2000);

		expect(warn).not.toHaveBeenCalled();
		expect(onUpdateExit).not.toHaveBeenCalled();
		expect(onExpired).toHaveBeenCalledOnce();
		expect(expiredMessage(onExpired)).toStartWith(
			[
				"studio-cli: Studio exited to install version 0.751.0.7511587, and this launch mode cannot keep the installer running.",
				"  Open Roblox Studio once by hand to let it update, then run again.",
				`  Studio log: ${OUTPUT_FILE}`,
			].join("\n"),
		);
	});

	it("should fail after the grace when a launch without an update log exits", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		useFakeTimeouts(onTestFinished);
		const { exits, onExpired } = processWatch({ reportsStudioExit: false });
		exits.emit("all");
		vi.advanceTimersByTime(2000);

		expect(expiredMessage(onExpired)).toStartWith(
			"studio-cli: Studio exited before it sent a result.",
		);
	});

	it("should ignore exits after it is cleared", ({ expect, onTestFinished }) => {
		expect.assertions(3);

		useFakeTimeouts(onTestFinished);
		const { exits, onExpired, onUpdateExit, volume, watch } = processWatch();
		writeOwnLog(volume, UPDATE_LOG);
		watch.clear();
		exits.emit("studio");
		exits.emit("all");
		vi.runAllTimers();

		expect(onExpired).not.toHaveBeenCalled();
		expect(onUpdateExit).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);
	});
});
