import type { RojoTreeNode } from "@isentinel/rojo-utils";

import { ConfigError } from "../../config/errors.ts";
import { isTreeNode } from "./tree-node-guards.ts";

export interface HoistedServiceSegment {
	name: string;
	serviceClass: string;
}

export interface HoistedService {
	properties: JSONObject;
	segments: Array<HoistedServiceSegment>;
}

export interface PackageHoist {
	packageName: string;
	services: ReadonlyArray<HoistedService>;
}

export function isSameValue(left: JSONValue, right: JSONValue): boolean {
	return JSON.stringify(left) === JSON.stringify(right);
}

export function mergeHoistedServices(hoists: ReadonlyArray<PackageHoist>): Array<HoistedService> {
	const merged = new Map<string, HoistedService>();
	const owners = new Map<string, { packageName: string; value: JSONValue }>();

	for (const { packageName, services } of hoists) {
		for (const service of services) {
			const pathKey = service.segments.map((segment) => segment.name).join("/");
			let target = merged.get(pathKey);
			if (target === undefined) {
				target = {
					properties: {},
					segments: service.segments,
				};
				merged.set(pathKey, target);
			}

			mergeServiceProperties({ owners, packageName, service, target });
		}
	}

	return [...merged.values()];
}

export function applyHoistedServices(
	tree: RojoTreeNode,
	hoisted: ReadonlyArray<HoistedService>,
): void {
	for (const service of hoisted) {
		let cursor = tree;
		for (const segment of service.segments) {
			const existing = cursor[segment.name];
			const node = isTreeNode(existing) ? existing : {};
			node.$className ??= segment.serviceClass;
			cursor[segment.name] = node;
			cursor = node;
		}

		cursor.$properties = { ...service.properties };
	}
}

function propertyLabel(nodePath: ReadonlyArray<string>, property: string): string {
	return [...(nodePath.length > 0 ? nodePath : ["DataModel"]), property].join(".");
}

function formatPropertyConflict({
	label,
	owner,
	rival,
}: {
	label: string;
	owner: { packageName: string; value: unknown };
	rival: { packageName: string; value: unknown };
}): string {
	return [
		`workspace packages disagree on \`${label}\`.`,
		"",
		`  - ${JSON.stringify(owner.value)} (declared by ${owner.packageName})`,
		`  - ${JSON.stringify(rival.value)} (declared by ${rival.packageName})`,
		"",
		"Every package in a workspace run shares one synthesized place, so a",
		"service property is a property of the whole run. Either align the value",
		"across each package's rojo project, or run the odd package on its own.",
	].join("\n");
}

function mergeServiceProperties({
	owners,
	packageName,
	service,
	target,
}: {
	owners: Map<string, { packageName: string; value: JSONValue }>;
	packageName: string;
	service: HoistedService;
	target: HoistedService;
}): void {
	const pathNames = service.segments.map((segment) => segment.name);
	const pathKey = pathNames.join("/");

	for (const [property, value] of Object.entries(service.properties)) {
		const ownerKey = `${pathKey}.${property}`;
		const owner = owners.get(ownerKey);
		if (owner !== undefined && !isSameValue(owner.value, value)) {
			throw new ConfigError(
				formatPropertyConflict({
					label: propertyLabel(pathNames, property),
					owner,
					rival: {
						packageName,
						value,
					},
				}),
			);
		}

		target.properties[property] = value;
		owners.set(ownerKey, { packageName, value });
	}
}
