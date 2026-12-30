import type { SourceBytes } from "@isentinel/luau-ast";
import { indexSourceBytes } from "@isentinel/luau-ast";
import { decodedMappings, TraceMap } from "@jridgewell/trace-mapping";

import { planAuthoredItems } from "../plan/authored-plan.ts";
import type { AuthoredPlan, PlanNode } from "../plan/plan-node.ts";
import { innermostAt, isInHead } from "../plan/plan-node.ts";
import type { LuauRange } from "./luau-statements.ts";

export interface SourceLookup {
	readonly functionAt: (range: LuauRange) => PlanNode | undefined;
	readonly plan: AuthoredPlan;
	readonly targetAt: (range: LuauRange) => MappedTarget;
}

interface MappedTarget {
	readonly declarations: PlanNode | undefined;
	readonly node: PlanNode | undefined;
}

interface MapContext {
	readonly bytes: SourceBytes;
	readonly lines: ReturnType<typeof decodedMappings>;
	readonly plan: AuthoredPlan;
}

export function createSourceLookup({
	luauSource,
	source,
	sourceMap,
}: {
	luauSource: string;
	source: string;
	sourceMap: string;
}): SourceLookup {
	const map = {
		bytes: indexSourceBytes(luauSource),
		lines: decodedMappings(new TraceMap(sourceMap)),
		plan: planAuthoredItems(source),
	} satisfies MapContext;
	return {
		functionAt: (range) => headAt(map.plan, offsetsIn(map, range)),
		plan: map.plan,
		targetAt: (range) => targetAt(map.plan, offsetsIn(map, range)),
	};
}

function mappedOffsets(
	plan: AuthoredPlan,
	{
		limit,
		segments,
		start,
	}: {
		limit: number;
		segments: ReturnType<typeof decodedMappings>[number];
		start: number;
	},
): Array<number> {
	const floor = segments.findLastIndex((segment) => segment[0] <= start);
	const offsets: Array<number> = [];
	for (const [index, segment] of segments.entries()) {
		const [column] = segment;
		if (segment.length === 1 || index < floor || column >= limit) {
			continue;
		}

		const offset = plan.offsetOf({ column: segment[3], line: segment[2] + 1 });
		if (offset !== undefined) {
			offsets.push(offset);
		}
	}

	return offsets;
}

function offsetsIn(map: MapContext, { from, until }: LuauRange): Array<number> {
	const start = map.bytes.toUtf16Column(from.line, from.column) - 1;
	const limit =
		until.line === from.line ? map.bytes.toUtf16Column(until.line, until.column) - 1 : Infinity;
	return mappedOffsets(map.plan, { limit, segments: map.lines[from.line - 1] ?? [], start });
}

function headAt(plan: AuthoredPlan, offsets: ReadonlyArray<number>): PlanNode | undefined {
	for (const offset of offsets) {
		for (
			let node: PlanNode | undefined = innermostAt(plan.root, offset);
			node !== undefined;
			node = node.parent
		) {
			if (isInHead(node, offset)) {
				return node;
			}
		}
	}

	return undefined;
}

function throughWrappers(node: PlanNode): PlanNode | undefined {
	let current = node;
	while (current.kind === "wrapper") {
		const [only] = current.children;
		if (only === undefined || current.children.length !== 1) {
			return undefined;
		}

		current = only;
	}

	return current;
}

function targetAt(plan: AuthoredPlan, offsets: ReadonlyArray<number>): MappedTarget {
	let declarations: PlanNode | undefined;
	for (const offset of offsets) {
		const innermost = innermostAt(plan.root, offset);
		const node = throughWrappers(innermost);
		if (node !== undefined) {
			return { declarations: undefined, node };
		}

		declarations ??= innermost.construct === "VariableDeclaration" ? innermost : undefined;
	}

	return { declarations, node: undefined };
}
