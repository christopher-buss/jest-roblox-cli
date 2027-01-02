import { buildRbxlx, synthesizeWorkspaceAsync } from "#test/helpers/e2e/workspace-place.ts";

export interface FixtureInstance {
	name: string;
	children?: Array<FixtureInstance>;
	instanceClass: string;
	properties?: Array<string>;
}

export interface FixturePlaceOptions {
	files: Record<string, string>;
	service: string;
}

export const FIXTURE_PACKAGE = "fixture";

export function modelXml(root: FixtureInstance): string {
	return [
		'<roblox version="4">',
		...itemXml({ indent: "  ", node: root, referent: "0" }),
		"</roblox>",
	].join("\n");
}

export async function buildFixturePlaceAsync({
	files,
	service,
}: FixturePlaceOptions): Promise<string> {
	const mount = `game-assets/${service}`;
	const mounted = Object.entries(files).map(([fileName, contents]) => {
		return [`${mount}/${fileName}`, contents] as const;
	});
	const { projectPath } = await synthesizeWorkspaceAsync({
		packages: [
			{
				name: FIXTURE_PACKAGE,
				files: { ...Object.fromEntries(mounted), "tests/probe.spec.luau": "return {}\n" },
				tree: {
					ServerScriptService: {
						$className: "ServerScriptService",
						Tests: { $path: "tests" },
					},
					[service]: { $className: service, $path: mount },
				},
			},
		],
	});

	return buildRbxlx(projectPath);
}

function itemXml({
	indent,
	node,
	referent,
}: {
	indent: string;
	node: FixtureInstance;
	referent: string;
}): Array<string> {
	return [
		`${indent}<Item class="${node.instanceClass}" referent="${referent}">`,
		`${indent}\t<Properties>`,
		`${indent}\t\t<string name="Name">${node.name}</string>`,
		...(node.properties ?? []).map((property) => `${indent}\t\t${property}`),
		`${indent}\t</Properties>`,
		...(node.children ?? []).flatMap((child, index) => {
			return itemXml({
				indent: `${indent}\t`,
				node: child,
				referent: `${referent}-${index}`,
			});
		}),
		`${indent}</Item>`,
	];
}
