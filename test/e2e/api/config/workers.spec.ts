import { loadConfig } from "@isentinel/jest-roblox/api";

import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";

import { createFixtureSandbox } from "#test/helpers/e2e/helpers.ts";

const RBXTS_FIXTURE = path.resolve(__dirname, "../../fixtures/rbxts-project");

async function loadRootAsync(root: string) {
	const sandbox = createFixtureSandbox(RBXTS_FIXTURE);
	writeFileSync(
		path.join(sandbox, "jest.config.ts"),
		`import { defineConfig } from "@isentinel/jest-roblox";

export default defineConfig({
	rojoProject: "default.project.json",
	test: { projects: [{ test: { displayName: "unit", include: ["src/**/*.spec.ts"], outDir: "out" } }] },
	${root}
});
`,
	);
	return loadConfig({ cwd: sandbox });
}

describe("config / r-engine File Workers", () => {
	it("should leave workers unset when the config does not name it", async ({ expect }) => {
		expect.assertions(1);

		const config = await loadRootAsync('backend: "r-engine",');

		expect(config.workers).toBeUndefined();
	});

	it("should keep a count, a share of the CPUs, and isolate from the workers block", async ({
		expect,
	}) => {
		expect.assertions(2);

		const share = await loadRootAsync(
			'backend: "r-engine", workers: { isolate: true, max: "50%" },',
		);
		const count = await loadRootAsync('backend: "r-engine", workers: { max: 3 },');

		expect(share.workers).toStrictEqual({ isolate: true, max: "50%" });
		expect(count.workers).toStrictEqual({ max: 3 });
	});

	it("should reject a worker count that is not a number, a percentage or auto", async ({
		expect,
	}) => {
		expect.assertions(1);

		await expect(
			loadRootAsync('backend: "r-engine", workers: { max: "many" },'),
		).rejects.toThrow("workers.max");
	});

	it("should load the workers block for another backend", async ({ expect }) => {
		expect.assertions(1);

		const config = await loadRootAsync('backend: "open-cloud", workers: { max: 4 },');

		expect(config.backend).toBe("open-cloud");
	});
});
