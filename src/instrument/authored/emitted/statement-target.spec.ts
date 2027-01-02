import type { AstStat } from "@isentinel/luau-ast/ast";
import { loadLuauParser } from "@isentinel/luau-ast/parser";

import { describe, it } from "vitest";

import type { PlanNode } from "../plan/plan-node.ts";
import type { SourceLookup } from "./source-lookup.ts";
import type { PathState } from "./statement-target.ts";
import { statementTarget } from "./statement-target.ts";

type MappedTarget = ReturnType<SourceLookup["targetAt"]>;

const parser = loadLuauParser();

const UNMAPPED = { declarations: undefined, node: undefined } satisfies MappedTarget;

function statements(...source: Array<string>): Array<AstStat> {
	const parsed = parser.parse(["local self", ...source, ""].join("\n"));
	if (!parsed.ok) {
		throw new Error(parsed.errors.join("; "));
	}

	return parsed.root.body.slice(1);
}

function planNode(
	fields: Partial<PlanNode> & Pick<PlanNode, "kind">,
	children: Array<PlanNode> = [],
): PlanNode {
	const node = {
		id: undefined,
		name: undefined,
		alternate: undefined,
		bodyStart: 0,
		children,
		construct: fields.kind,
		end: 0,
		hasPrologue: false,
		headStart: 0,
		ignored: false,
		isStatic: false,
		parent: undefined,
		start: 0,
		...fields,
	} satisfies PlanNode;
	for (const child of children) {
		Object.assign(child, { parent: node });
	}

	return node;
}

function field(name: string, isStatic = false): PlanNode {
	return planNode({ id: 1, name, construct: "PropertyDefinition", isStatic, kind: "statement" });
}

function stateIn(scope: PlanNode): PathState {
	return { active: new Set(), closed: new Set(), mayHaveRun: new Set(), scope };
}

function twoDeclarators(): {
	first: PlanNode;
	mapped: Map<number, MappedTarget>;
	scope: PlanNode;
	second: PlanNode;
	state: PathState;
} {
	const first = planNode({ id: 1, name: "a", kind: "statement" });
	const second = planNode({ id: 2, name: "b", kind: "statement" });
	const declarations = planNode({ construct: "VariableDeclaration", kind: "wrapper" }, [
		first,
		second,
	]);
	const scope = planNode({ kind: "wrapper" }, [declarations]);
	const mapped = new Map([[1, { declarations, node: undefined }]]);
	return { first, mapped, scope, second, state: stateIn(scope) };
}

function targetOf({
	isBodyTop = false,
	mapped = new Map(),
	scope,
	source,
	state = stateIn(scope),
}: {
	isBodyTop?: boolean;
	mapped?: Map<number, MappedTarget>;
	scope: PlanNode;
	source: Array<string>;
	state?: PathState;
}): PlanNode {
	const [statement, ...following] = statements(...source);
	return statementTarget(
		{ targetAt: (range) => mapped.get(range.from.line - 1) ?? UNMAPPED },
		{ following, isBodyTop, state, statement: statement! },
	);
}

describe(statementTarget, () => {
	it("should take the statement the Luau statement maps into", ({ expect }) => {
		expect.assertions(1);

		const statement = planNode({ id: 1, kind: "statement" });
		const scope = planNode({ kind: "wrapper" }, [statement]);

		expect(
			targetOf({
				mapped: new Map([[1, { declarations: undefined, node: statement }]]),
				scope,
				source: ["f()"],
			}),
		).toBe(statement);
	});

	it("should take the next open declarator and close it once a local binds its name", ({
		expect,
	}) => {
		expect.assertions(4);

		const { first, mapped, scope, second, state } = twoDeclarators();

		expect(targetOf({ mapped, scope, source: ["local temp = f()"], state })).toBe(first);
		expect(targetOf({ mapped, scope, source: ["local a = temp"], state })).toBe(first);
		expect(targetOf({ mapped, scope, source: ["local b = g()"], state })).toBe(second);
		expect(targetOf({ mapped, scope, source: ["local c = h()"], state })).toBe(scope);
	});

	it("should close a declarator once any local of a statement binds its name", ({ expect }) => {
		expect.assertions(2);

		const { first, mapped, scope, second, state } = twoDeclarators();

		expect(targetOf({ mapped, scope, source: ["local a, x = f()"], state })).toBe(first);
		expect(targetOf({ mapped, scope, source: ["local y = g()"], state })).toBe(second);
	});

	it("should give an unmapped if to the else-if statement of its scope", ({ expect }) => {
		expect.assertions(3);

		const alternate = planNode({ id: 2, kind: "statement" });
		const scope = planNode({ id: 1, alternate, kind: "statement" }, [alternate]);
		const func = planNode({ kind: "function" });

		expect(targetOf({ scope, source: ["if c then", "end"] })).toBe(alternate);
		expect(targetOf({ scope, source: ["f()"] })).toBe(scope);
		expect(
			targetOf({
				mapped: new Map([[1, { declarations: undefined, node: func }]]),
				scope,
				source: ["if c then", "end"],
			}),
		).toBe(func);
	});

	it("should give an instance or static field assignment to its field", ({ expect }) => {
		expect.assertions(3);

		const size = field("size");
		const count = field("count", true);
		const constructor = planNode({ name: "constructor", kind: "function" });
		const owner = planNode({ kind: "class" }, [
			size,
			count,
			planNode({ kind: "wrapper" }, [constructor]),
		]);

		expect(targetOf({ scope: constructor, source: ["self.size = 1"] })).toBe(size);
		expect(targetOf({ scope: owner, source: ["Box.count = 0"] })).toBe(count);
		expect(targetOf({ scope: owner, source: ["Box[key] = 0"] })).toBe(owner);
	});

	it("should give no field an assignment that matches no single field of the class", ({
		expect,
	}) => {
		expect.assertions(4);

		const constructor = planNode({ name: "constructor", kind: "function" });
		planNode({ kind: "class" }, [
			field("size"),
			field("size"),
			field("count", true),
			field("width"),
			planNode({ name: "label", construct: "MethodDefinition", kind: "function" }),
			constructor,
		]);

		expect(targetOf({ scope: constructor, source: ["self.size = 1"] })).toBe(constructor);
		expect(targetOf({ scope: constructor, source: ["self.count = 1"] })).toBe(constructor);
		expect(targetOf({ scope: constructor, source: ["self.label = 1"] })).toBe(constructor);
		expect(targetOf({ scope: constructor, source: ["self.width, self.label = 1, 2"] })).toBe(
			constructor,
		);
	});

	it("should give fields only to assignments in the class or its constructor", ({ expect }) => {
		expect.assertions(3);

		const method = planNode({ name: "grow", kind: "function" });
		const named = planNode({ name: "constructor", kind: "statement" });
		const nested = planNode({ name: "constructor", kind: "function" });
		planNode({ kind: "class" }, [field("size"), method, named]);
		planNode({ name: "outer", kind: "function" }, [field("size"), nested]);

		expect(targetOf({ scope: method, source: ["self.size = 1"] })).toBe(method);
		expect(targetOf({ scope: named, source: ["self.size = 1"] })).toBe(named);
		expect(targetOf({ scope: nested, source: ["self.size = 1"] })).toBe(nested);
	});

	it("should give unmapped temporaries to the field the run of them assigns", ({ expect }) => {
		expect.assertions(3);

		const size = field("size");
		const owner = planNode({ kind: "class" }, [size]);

		expect(
			targetOf({
				scope: owner,
				source: ["local t = 0", "t += 1", "t = t * 2", "helper()", "self.size = t"],
			}),
		).toBe(size);
		expect(
			targetOf({
				scope: owner,
				source: ["local t = 0", "Base.constructor(self)", "self.size = t"],
			}),
		).toBe(owner);
		expect(
			targetOf({
				mapped: new Map([[2, { declarations: undefined, node: owner }]]),
				scope: owner,
				source: ["local t = 0", "other()", "self.size = t"],
			}),
		).toBe(owner);
	});

	it("should look ahead for a field only from an unmapped line and through local writes", ({
		expect,
	}) => {
		expect.assertions(3);

		const size = field("size");
		const owner = planNode({ kind: "class" }, [size]);

		expect(
			targetOf({
				mapped: new Map([[1, { declarations: undefined, node: owner }]]),
				scope: owner,
				source: ["local t = 0", "self.size = t"],
			}),
		).toBe(owner);
		expect(
			targetOf({
				scope: owner,
				source: ["local t = 0", "t, other.x = 1, 2", "self.size = t"],
			}),
		).toBe(owner);
		expect(
			targetOf({ scope: owner, source: ["local t = 0", "other.x += 1", "self.size = t"] }),
		).toBe(owner);
	});

	it("should give an unmapped line at the top of a one-statement function to that statement", ({
		expect,
	}) => {
		expect.assertions(3);

		const only = planNode({ id: 1, kind: "statement" });
		const body = planNode({ kind: "function" }, [planNode({ kind: "wrapper" }, [only])]);
		const outer = planNode({ kind: "function" }, [planNode({ kind: "function" })]);

		expect(targetOf({ isBodyTop: true, scope: body, source: ["f()"] })).toBe(only);
		expect(targetOf({ scope: body, source: ["f()"] })).toBe(body);
		expect(targetOf({ isBodyTop: true, scope: outer, source: ["f()"] })).toBe(outer);
	});
});
