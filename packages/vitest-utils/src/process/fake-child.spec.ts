import { describe, it } from "vitest";

import { createFakeChild } from "./fake-child.ts";

describe(createFakeChild, () => {
	it("should give the child process id 42 by default", ({ expect }) => {
		expect.assertions(1);

		expect(createFakeChild().pid).toBe(42);
	});

	it("should use the given process id", ({ expect }) => {
		expect.assertions(1);

		expect(createFakeChild({ pid: 7 }).pid).toBe(7);
	});

	it("should record each signal and report success", ({ expect }) => {
		expect.assertions(2);

		const child = createFakeChild();

		expect([child.kill("SIGTERM"), child.kill()]).toStrictEqual([true, true]);
		expect(child.kills).toStrictEqual(["SIGTERM", undefined]);
	});

	it("should carry data on its streams", async ({ expect }) => {
		expect.assertions(1);

		const child = createFakeChild();
		child.stdout.setEncoding("utf8");
		child.stdout.end("out");

		await expect(child.stdout.toArray()).resolves.toStrictEqual(["out"]);
	});

	it("should emit close with a null code after a kill when asked to", async ({ expect }) => {
		expect.assertions(1);

		const child = createFakeChild({ closeOnKill: true });
		const closed = new Promise((resolve) => {
			child.once("close", resolve);
		});
		child.kill("SIGKILL");

		await expect(closed).resolves.toBeNull();
	});

	it("should stay open after a kill by default", async ({ expect }) => {
		expect.assertions(1);

		const child = createFakeChild();
		const events: Array<string> = [];
		child.once("close", () => {
			events.push("close");
		});
		child.kill("SIGKILL");
		await Promise.resolve();

		expect(events).toBeEmpty();
	});
});
