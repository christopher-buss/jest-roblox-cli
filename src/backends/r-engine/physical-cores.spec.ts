import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import { describe, it, vi } from "vitest";

import { physicalCoreCount } from "./physical-cores.ts";

describe(physicalCoreCount, () => {
	it("should cap the physical core count at the available parallelism", ({ expect }) => {
		expect.assertions(2);

		const run = vi.fn<() => string>().mockReturnValue("4\n");

		expect(physicalCoreCount({ platform: "darwin", readAvailable: () => 2, run })).toBe(2);
		expect(run).toHaveBeenCalledExactlyOnceWith("sysctl", ["-n", "hw.physicalcpu"], {
			encoding: "utf8",
			timeout: 5000,
			windowsHide: true,
		});
	});

	it("should use the available logical processors when the host cannot read topology", ({
		expect,
	}) => {
		expect.assertions(1);

		expect(
			physicalCoreCount({
				platform: "win32",
				readAvailable: () => 8,
				run: () => {
					throw new Error("host query failed");
				},
			}),
		).toBe(8);
	});

	it("should count online physical cores on Linux from the CPU topology files", ({ expect }) => {
		expect.assertions(2);

		const root = "/sys/devices/system/cpu";
		const { fileSystem } = createMemoryFileSystem({
			[`${root}/cpu0/topology/core_cpus_list`]: "0,5\n",
			[`${root}/cpu1/topology/core_cpus_list`]: "1\n",
			[`${root}/cpu2/topology/core_cpus_list`]: "2\n",
			[`${root}/cpu5/topology/core_cpus_list`]: "0,5\n",
			[`${root}/online`]: "0-2,5\n",
		});
		const run = vi.fn<() => string>();

		expect(
			physicalCoreCount({
				platform: "linux",
				readAvailable: () => 8,
				readText: fileSystem.readFileSync,
				run,
			}),
		).toBe(3);
		expect(run).not.toHaveBeenCalled();
	});

	it.for(["", "0"])(
		"should fall back when Linux topology is incomplete (%j)",
		(online, { expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem({
				"/sys/devices/system/cpu/cpu0/topology/core_cpus_list": " \t\n",
				"/sys/devices/system/cpu/online": online,
			});

			expect(
				physicalCoreCount({
					platform: "linux",
					readAvailable: () => 8,
					readText: fileSystem.readFileSync,
				}),
			).toBe(8);
		},
	);

	it.for(["2-1,0", "0-99999999999999999"])(
		"should reject invalid online ranges before reading any core topology (%j)",
		(online, { expect }) => {
			expect.assertions(2);

			const root = "/sys/devices/system/cpu";
			const { fileSystem } = createMemoryFileSystem({
				[`${root}/cpu0/topology/core_cpus_list`]: "0\n",
				[`${root}/online`]: online,
			});
			const readText = vi.fn<(file: string, encoding: "utf8") => string>((file, encoding) => {
				return fileSystem.readFileSync(file, encoding);
			});

			expect(physicalCoreCount({ platform: "linux", readAvailable: () => 8, readText })).toBe(
				8,
			);
			expect(readText).toHaveBeenCalledExactlyOnceWith(`${root}/online`, "utf8");
		},
	);

	it("should use the Windows physical core count when available", ({ expect }) => {
		expect.assertions(2);

		const run = vi.fn<() => string>().mockReturnValue("6\r\n");

		expect(physicalCoreCount({ platform: "win32", readAvailable: () => 8, run })).toBe(6);
		expect(run).toHaveBeenCalledExactlyOnceWith(
			"powershell.exe",
			[
				"-NoProfile",
				"-NonInteractive",
				"-Command",
				"(Get-CimInstance Win32_Processor -Property NumberOfCores | Measure-Object NumberOfCores -Sum).Sum",
			],
			{ encoding: "utf8", timeout: 5000, windowsHide: true },
		);
	});

	it.for(["", "unknown", "-2", "1.5"])(
		"should fall back for an invalid core count (%j)",
		(result, { expect }) => {
			expect.assertions(1);

			expect(
				physicalCoreCount({
					platform: "darwin",
					readAvailable: () => 8,
					run: () => result,
				}),
			).toBe(8);
		},
	);

	it("should fall back on an unknown platform", ({ expect }) => {
		expect.assertions(2);

		const run = vi.fn<() => string>().mockReturnValue("4");

		expect(physicalCoreCount({ platform: "freebsd", readAvailable: () => 8, run })).toBe(8);
		expect(run).not.toHaveBeenCalled();
	});
});
