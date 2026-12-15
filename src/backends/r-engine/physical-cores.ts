import type { ExecFileSyncOptionsWithStringEncoding } from "node:child_process";
import { availableParallelism } from "node:os";
import process from "node:process";

import { nodeChildProcessRunner } from "../../utils/child-process.ts";
import { nodeFileSystem } from "../../utils/file-system.ts";

type ReadCommand = (
	command: string,
	args: Array<string>,
	options: ExecFileSyncOptionsWithStringEncoding,
) => string;

const COMMAND_OPTIONS = {
	encoding: "utf8",
	timeout: 5000,
	windowsHide: true,
} satisfies ExecFileSyncOptionsWithStringEncoding;

type ReadText = (file: string, encoding: "utf8") => string;

const CPU_TOPOLOGY_ROOT = "/sys/devices/system/cpu";
const CPU_RANGE = /^(\d+)(?:-(\d+))?$/u;

export function physicalCoreCount({
	platform = process.platform,
	readAvailable = availableParallelism,
	readText = nodeFileSystem.readFileSync,
	run = nodeChildProcessRunner.execFileSync,
}: {
	platform?: NodeJS.Platform;
	readAvailable?: () => number;
	readText?: ReadText;
	run?: ReadCommand;
} = {}): number {
	const available = readAvailable();
	try {
		const physical =
			platform === "linux" ? readLinuxCores(readText) : readPhysicalCores(platform, run);
		return Number.isSafeInteger(physical) && physical > 0
			? Math.min(physical, available)
			: available;
	} catch {
		return available;
	}
}

function readPhysicalCores(platform: NodeJS.Platform, run: ReadCommand): number {
	if (platform === "darwin") {
		return Number(run("sysctl", ["-n", "hw.physicalcpu"], COMMAND_OPTIONS));
	}

	if (platform === "win32") {
		return Number(
			run(
				"powershell.exe",
				[
					"-NoProfile",
					"-NonInteractive",
					"-Command",
					"(Get-CimInstance Win32_Processor | Measure-Object NumberOfCores -Sum).Sum",
				],
				COMMAND_OPTIONS,
			),
		);
	}

	return 0;
}

function readLinuxCores(readText: ReadText): number {
	const cores = new Set<string>();
	const online = readText(`${CPU_TOPOLOGY_ROOT}/online`, "utf8").trim().split(",");
	for (const range of online) {
		const bounds = CPU_RANGE.exec(range);
		if (bounds === null) {
			return 0;
		}

		const first = Number(bounds[1]);
		const last = Number(bounds[2] ?? bounds[1]);
		if (!Number.isSafeInteger(last) || last < first) {
			return 0;
		}

		for (let cpu = first; cpu <= last; cpu += 1) {
			const siblings = readText(
				`${CPU_TOPOLOGY_ROOT}/cpu${cpu.toString()}/topology/core_cpus_list`,
				"utf8",
			).trim();
			if (siblings === "") {
				return 0;
			}

			cores.add(siblings);
		}
	}

	return cores.size;
}
