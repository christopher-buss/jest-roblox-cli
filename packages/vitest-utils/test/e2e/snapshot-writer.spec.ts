import fs from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import { createVitest } from "vitest/node";

import { createTemporaryDirectory } from "#src/integration.ts";

const GUARD = path.join(import.meta.dirname, "../../src/setup/no-disk-write.ts");
const SPEC = "value.spec.ts";
const SNAPSHOT = "__snapshots__/value.spec.ts.snap";

function spec(value: string): string {
	return [
		'import fs from "node:fs";',
		"",
		'test("guard", () => {',
		'\texpect(() => fs.writeFileSync("written.txt", "")).toThrow("may not write the real disk");',
		"});",
		"",
		'test("value", () => {',
		`\texpect(${JSON.stringify(value)}).toMatchSnapshot();`,
		"});",
		"",
	].join("\n");
}

async function runVitestAsync(options: {
	readonly root: string;
	readonly update: "all" | "new";
}): Promise<Array<string>> {
	await using stack = new AsyncDisposableStack();
	const instance = stack.adopt(
		await createVitest({
			config: false,
			globals: true,
			reporters: [],
			root: options.root,
			setupFiles: [GUARD],
			update: options.update,
			watch: false,
		}),
		async (created) => created.close(),
	);
	const result = await instance.start();
	return result.testModules.flatMap((module) => {
		return module.children
			.allTests()
			.map((test) => `${test.name}: ${test.result().state}`)
			.toArray();
	});
}

describe("disk-write guard with Vitest's snapshot writer", () => {
	it("should write a new snapshot, then rewrite it on update", async ({ expect }) => {
		expect.assertions(4);

		const root = createTemporaryDirectory("snapshot-writer-", { [SPEC]: spec("first") });

		const written = await runVitestAsync({ root, update: "new" });

		expect(written).toStrictEqual(["guard: passed", "value: passed"]);
		expect(fs.readFileSync(path.join(root, SNAPSHOT), "utf8")).toContain('"first"');

		fs.writeFileSync(path.join(root, SPEC), spec("second"));
		const updated = await runVitestAsync({ root, update: "all" });

		expect(updated).toStrictEqual(["guard: passed", "value: passed"]);
		expect(fs.readFileSync(path.join(root, SNAPSHOT), "utf8")).toContain('"second"');
	});
});
