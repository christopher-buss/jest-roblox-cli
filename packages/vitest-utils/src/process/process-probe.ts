import type process from "node:process";

export function bindProcessProbe(kill: typeof process.kill): (pid: number) => boolean {
	return (pid) => {
		try {
			return kill(pid, 0);
		} catch {
			return false;
		}
	};
}
