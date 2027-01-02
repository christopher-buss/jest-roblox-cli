import { fromAny } from "@total-typescript/shoehorn";

import type { ChildProcessRunner } from "#src/process/child-process.ts";

export function headlessStudioInstall({
	channel = "zheadlessdaemon",
}: {
	readonly channel?: string;
} = {}): {
	readonly childProcess: ChildProcessRunner;
	readonly commands: Array<string>;
	readonly studioPath: string;
} {
	const commands: Array<string> = [];
	return {
		childProcess: fromAny({
			execFileSync: (command: string, args: ReadonlyArray<string>) => {
				commands.push(command);
				if (command === "reg.exe") {
					return `    www.roblox.com    REG_SZ    ${channel}\r\n`;
				}

				return args.includes("www.roblox.com") ? `${channel}\n` : "0.752.400.7521760\n";
			},
		}),
		commands,
		studioPath: "/Applications/RobloxStudio.app/Contents/MacOS/RobloxStudio",
	};
}
