import type { ChildProcess } from "node:child_process";
import process from "node:process";

import type { HiddenLaunchRequest } from "./hidden-helper.ts";
import { launchThroughHelper } from "./hidden-helper.ts";
import { followStudioUpdate } from "./macos-update.ts";
import type { StudioCliProcess } from "./studio/cli/cli-types.ts";
import { killPosixStudio } from "./studio/cli/process-tree.ts";

interface MacosLaunchRequest extends HiddenLaunchRequest {
	runScriptFile: string;
}

const BUNDLE_ENV = "JEST_ROBLOX_MACOS_BUNDLE";
const ARGS_ENV = "JEST_ROBLOX_MACOS_ARGS";
const PID_ENV = "JEST_ROBLOX_MACOS_PID";

const APP_EXECUTABLE_PATTERN = /^(?<bundle>.+\.app)\/Contents\/MacOS\/[^/]+$/u;

const KEEP_HIDDEN_LOOP = `
while (!app.isTerminated) {
	if (!app.isHidden && !app.isActive) {
		app.hide;
	}

	loop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.1));
}
`;

const HELPER_SCRIPT = `
ObjC.import("AppKit");
const env = $.NSProcessInfo.processInfo.environment;
const url = $.NSURL.fileURLWithPath(env.objectForKey("${BUNDLE_ENV}"));
const args = JSON.parse(ObjC.unwrap(env.objectForKey("${ARGS_ENV}")));
const configuration = $.NSMutableDictionary.dictionary;
configuration.setObjectForKey($(args), $.NSWorkspaceLaunchConfigurationArguments);
const studioEnvironment = env.mutableCopy;
studioEnvironment.removeObjectForKey("${ARGS_ENV}");
studioEnvironment.removeObjectForKey("${BUNDLE_ENV}");
configuration.setObjectForKey(studioEnvironment, $.NSWorkspaceLaunchConfigurationEnvironment);
const error = $();
const app = $.NSWorkspace.sharedWorkspace.launchApplicationAtURLOptionsConfigurationError(
	url,
	0x200 | 0x80000 | 0x100,
	configuration,
	error,
);
if (app.isNil()) {
	throw new Error(ObjC.unwrap(error.localizedDescription));
}

const line = $(app.processIdentifier + "\\n").dataUsingEncoding($.NSUTF8StringEncoding);
$.NSFileHandle.fileHandleWithStandardOutput.writeData(line);
const loop = $.NSRunLoop.currentRunLoop;
${KEEP_HIDDEN_LOOP}`;

const HIDE_SCRIPT = `
ObjC.import("AppKit");
const environment = $.NSProcessInfo.processInfo.environment;
const pid = Number(ObjC.unwrap(environment.objectForKey("${PID_ENV}")));
const loop = $.NSRunLoop.currentRunLoop;
let app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
for (let tries = 0; app.isNil() && tries < 100; tries += 1) {
	loop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.1));
	app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
}

if (app.isNil()) {
	throw new Error("Studio is not a running application.");
}
${KEEP_HIDDEN_LOOP}`;

export function findAppBundle(studioPath: string): string | undefined {
	return APP_EXECUTABLE_PATTERN.exec(studioPath)?.groups?.["bundle"];
}

export function launchHiddenOnMacos(request: MacosLaunchRequest, bundle: string): StudioCliProcess {
	function killStudio(pid: number): void {
		killPosixStudio({
			childProcess: request.childProcess,
			hasOwnGroup: false,
			isDirectChildRunning: false,
			pid,
			studioPath: request.studioPath,
		});
	}

	const first = launchThroughHelper({
		fileSystem: request.fileSystem,
		killStudio,
		label: "macOS hidden",
		placeFile: request.placeFile,
		reportsStudioExit: false,
		spawnHelper: () => spawnHelper(request, bundle),
	});
	return followStudioUpdate(first, {
		...request,
		hideStudio: (pid) => {
			hideStudio(request, pid);
		},
		killStudio,
	});
}

function hideStudio(request: HiddenLaunchRequest, pid: number): void {
	const helper = request.childProcess.spawn(
		"osascript",
		["-l", "JavaScript", "-e", HIDE_SCRIPT],
		{
			detached: true,
			env: { ...request.environment, [PID_ENV]: pid.toString() },
			stdio: "ignore",
			windowsHide: true,
		},
	);
	helper.on("error", (error) => {
		process.stderr.write(`studio-cli: Could not hide the updated Studio. ${error.message}\n`);
	});
	helper.unref();
}

function spawnHelper(request: HiddenLaunchRequest, bundle: string): ChildProcess {
	return request.childProcess.spawn("osascript", ["-l", "JavaScript", "-e", HELPER_SCRIPT], {
		detached: true,
		env: {
			...request.environment,
			[ARGS_ENV]: JSON.stringify(request.args),
			[BUNDLE_ENV]: bundle,
		},
		stdio: ["ignore", "pipe", "pipe"],
		windowsHide: true,
	});
}
