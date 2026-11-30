import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import { describe, it } from "vitest";

import { SANDBOX_PREFIX, sweepStaleSandboxes } from "./sandbox-sweep.ts";

const ROOT = "/sandboxes";
const NOW = Date.UTC(2026, 0, 2);
const ONE_DAY_AGO = new Date(NOW - 24 * 60 * 60 * 1000);
const ONE_MINUTE_AGO = new Date(NOW - 60 * 1000);

function seedSandbox(name: string, modified: Date) {
	const memory = createMemoryFileSystem(
		{ [`${ROOT}/${name}/rbxts-project/src/a.spec.ts`]: "" },
		"/",
	);
	memory.volume.utimesSync(`${ROOT}/${name}`, modified, modified);
	return memory;
}

describe(sweepStaleSandboxes, () => {
	it("should delete a sandbox an interrupted run left behind", ({ expect }) => {
		expect.assertions(1);

		const leaked = `${SANDBOX_PREFIX}Ab3xYz`;
		const { fileSystem } = seedSandbox(leaked, ONE_DAY_AGO);

		sweepStaleSandboxes({ fileSystem, now: NOW, root: ROOT });

		expect(fileSystem.existsSync(`${ROOT}/${leaked}`)).toBeFalse();
	});

	it("should leave a renamed sandbox kept for inspection alone", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = seedSandbox("keep-the-failing-one", ONE_DAY_AGO);

		sweepStaleSandboxes({ fileSystem, now: NOW, root: ROOT });

		expect(fileSystem.existsSync(`${ROOT}/keep-the-failing-one`)).toBeTrue();
	});

	it("should leave a sandbox young enough to belong to a running suite", ({ expect }) => {
		expect.assertions(1);

		const inFlight = `${SANDBOX_PREFIX}Cd4wXy`;
		const { fileSystem } = seedSandbox(inFlight, ONE_MINUTE_AGO);

		sweepStaleSandboxes({ fileSystem, now: NOW, root: ROOT });

		expect(fileSystem.existsSync(`${ROOT}/${inFlight}`)).toBeTrue();
	});

	it("should skip an entry that disappears before it is measured", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem({ [`${ROOT}/.keep`]: "" }, "/");
		volume.symlinkSync(`${ROOT}/already-deleted`, `${ROOT}/${SANDBOX_PREFIX}Ef5zAb`);

		expect(() => {
			sweepStaleSandboxes({ fileSystem, now: NOW, root: ROOT });
		}).not.toThrow();
	});

	it("should do nothing when no run has made the root yet", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem({}, "/");

		expect(() => {
			sweepStaleSandboxes({ fileSystem, now: NOW, root: ROOT });
		}).not.toThrow();
	});
});
