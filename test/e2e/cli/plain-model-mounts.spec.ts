import { describe, it } from "vitest";

import type { FixtureInstance } from "#test/helpers/e2e/place-fixture.ts";
import {
	buildFixturePlaceAsync,
	FIXTURE_PACKAGE,
	modelXml,
} from "#test/helpers/e2e/place-fixture.ts";
import { nodeAt, readPlaceTree } from "#test/helpers/e2e/place-tree.ts";
import { rojoOnPath } from "#test/helpers/integration/helpers.ts";

const STAGE_PATH = ["ServerStorage", "__pkg_stage", FIXTURE_PACKAGE] as const;

const PROP = {
	name: "Prop",
	children: [{ name: "Base", instanceClass: "Part" }],
	instanceClass: "Model",
} satisfies FixtureInstance;

describe.skipIf(!rojoOnPath())("staged plain models", () => {
	it("should stage a mounted model with its own class and children", async ({ expect }) => {
		expect.assertions(2);

		const placeFile = await buildFixturePlaceAsync({
			files: { "Prop.rbxmx": modelXml(PROP) },
			service: "ReplicatedStorage",
		});
		const model = nodeAt(readPlaceTree(placeFile), [
			...STAGE_PATH,
			"ReplicatedStorage",
			"Prop",
		]);

		expect(model.instanceClass).toBe("Model");
		expect(model.children).toStrictEqual([
			{ name: "Base", children: [], instanceClass: "Part" },
		]);
	});

	it("should leave a plain model alone inside a stand-in it was nested in", async ({
		expect,
	}) => {
		expect.assertions(2);

		const placeFile = await buildFixturePlaceAsync({
			files: {
				"StarterPlayerScripts.rbxmx": modelXml({
					name: "StarterPlayerScripts",
					children: [PROP],
					instanceClass: "StarterPlayerScripts",
				}),
			},
			service: "StarterPlayer",
		});
		const standIn = nodeAt(readPlaceTree(placeFile), [
			...STAGE_PATH,
			"StarterPlayer",
			"StarterPlayerScripts",
		]);

		expect(standIn.instanceClass).toBe("Folder");
		expect(standIn.children).toStrictEqual([
			{
				name: "Prop",
				children: [{ name: "Base", children: [], instanceClass: "Part" }],
				instanceClass: "Model",
			},
		]);
	});
});
