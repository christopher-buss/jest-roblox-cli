import type { RunnerErrorCode } from "../protocol/runner/runner-error.ts";

const TASK_SCRIPT_PREFIX = /^TaskScript:\d+:\s*/;

export class LuauScriptError extends Error {
	public bannerOutput: string | undefined;
	public captureInstalled: boolean | undefined;
	public code: RunnerErrorCode | undefined;
	public gameOutput: string | undefined;
	public hookCauses: Array<string> | undefined;
	public phase: string | undefined;
	public timedOut: boolean | undefined;

	constructor(rawMessage: string) {
		super(rawMessage.replace(TASK_SCRIPT_PREFIX, ""));
	}
}
