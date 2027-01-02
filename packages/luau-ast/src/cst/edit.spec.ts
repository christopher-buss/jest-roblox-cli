import { describe, it } from "vitest";

import { numberNode, owned } from "#test/helpers/unit/cst";
import type {
	CstBlock,
	CstLocal,
	CstLocalDeclaration,
	CstLocalRef,
	CstNode,
	Trivia,
} from "./cst.ts";
import { createCstEdits, renameBinding, renameBindings } from "./edit.ts";

function makeBindings() {
	const number = numberNode();
	function name() {
		return { leading: [], text: "x", trailing: [] };
	}

	const declaration = {
		name: name(),
		binding: 0,
		location: number.location,
		type: "LocalDecl",
	} satisfies CstLocalDeclaration;
	const reference = {
		name: name(),
		binding: 0,
		location: number.location,
		type: "LocalRef",
	} satisfies CstLocalRef;
	const shadow = {
		name: name(),
		binding: 1,
		location: number.location,
		type: "LocalRef",
	} satisfies CstLocalRef;
	const root = {
		keyword: name(),
		location: number.location,
		type: "Local",
		values: [{ node: reference }, { node: shadow }, { node: number }],
		variables: [{ node: declaration }],
	} satisfies CstLocal;
	return { declaration, reference, root, shadow };
}

describe("edit", () => {
	describe(createCstEdits, () => {
		it("should reject a second replacement naming both callers", ({ expect }) => {
			expect.assertions(1);

			const target = numberNode();
			const edits = createCstEdits();
			edits.replace({ caller: "first", replacement: { text: "2" }, target });

			expect(() => {
				edits.replace({ caller: "second", replacement: { text: "3" }, target });
			}).toThrow("second cannot replace the Number at 1:1: first already replaced it");
		});

		it("should reject a second token text naming both callers", ({ expect }) => {
			expect.assertions(1);

			const target = numberNode().token;
			const edits = createCstEdits();
			edits.replaceToken({ caller: "first", slots: { text: "2" }, target });

			expect(() => {
				edits.replaceToken({ caller: "second", slots: { text: "3" }, target });
			}).toThrow('second cannot replace the text of token "1": first already replaced it');
		});
	});

	describe("token edits", () => {
		it("should join the slots of two edits and let a later trivia win", ({ expect }) => {
			expect.assertions(1);

			const target = numberNode().token;
			const space = { kind: "whitespace", text: " " } satisfies Trivia;
			const edits = createCstEdits();
			edits.replaceToken({ caller: "first", slots: { leading: [], trailing: [] }, target });
			edits.replaceToken({ caller: "second", slots: { text: "2" }, target });
			edits.replaceToken({ caller: "third", slots: { trailing: [space] }, target });

			expect(edits.tokenSlotsFor(target)).toStrictEqual({
				leading: [],
				text: "2",
				trailing: [space],
			});
		});

		it("should keep the caller of a text after an edit of the trivia", ({ expect }) => {
			expect.assertions(1);

			const target = numberNode().token;
			const edits = createCstEdits();
			edits.replaceToken({ caller: "first", slots: { text: "2" }, target });
			edits.replaceToken({ caller: "second", slots: { leading: [] }, target });

			expect(() => {
				edits.replaceToken({ caller: "third", slots: { text: "3" }, target });
			}).toThrow('third cannot replace the text of token "1": first already replaced it');
		});
	});

	describe("wrapped nodes", () => {
		it("should give the edit of the target to the inner node", ({ expect }) => {
			expect.assertions(4);

			const target = numberNode();
			const edits = createCstEdits();
			edits.replace({ caller: "first", replacement: { text: "2" }, target });
			let held: CstNode | undefined;
			edits.wrap({
				around: (inner) => {
					held = inner;
					return { body: [], location: inner.location, type: "Block" };
				},
				caller: "second",
				target,
			});

			expect(held).toStrictEqual(target);
			expect(edits.replacementFor(held!)).toStrictEqual({ text: "2" });
			expect(edits.callerFor(held!)).toBe("first");
			expect(edits.callerFor(target)).toBe("second");
		});

		it("should leave the inner node without an edit when the target has none", ({ expect }) => {
			expect.assertions(1);

			const edits = createCstEdits();
			let held: CstNode | undefined;
			edits.wrap({
				around: (inner) => {
					held = inner;
					return inner;
				},
				caller: "wrap",
				target: numberNode(),
			});

			expect(edits.callerFor(held!)).toBeUndefined();
		});
	});

	describe("replacement origins", () => {
		it("should give no origin when the target has no token", ({ expect }) => {
			expect.assertions(1);

			const replacement = numberNode();
			const { location } = replacement;
			const target = { body: [], location, type: "Block" } satisfies CstNode;
			createCstEdits().replace({ caller: "rule", replacement, target });

			expect(replacement.token).toStrictEqual({
				...numberNode().token,
				generatedBy: "rule",
			});
		});
	});

	describe("own trivia", () => {
		it("should take no origin and no caller from the target", ({ expect }) => {
			expect.assertions(3);

			const target = numberNode();
			owned(target.token).origin = target.location;
			const replacement = numberNode();
			const edits = createCstEdits();

			expect(edits.hasOwnTrivia(target)).toBeFalse();

			edits.replace({ caller: "own", replacement, target, trivia: "own" });

			expect(edits.hasOwnTrivia(target)).toBeTrue();
			expect(replacement.token).toStrictEqual(numberNode().token);
		});
	});

	describe("binding renames", () => {
		it("should rename declarations and references by identity while leaving shadowed names", ({
			expect,
		}) => {
			expect.assertions(2);

			const { declaration, reference, root, shadow } = makeBindings();

			renameBindings(root, new Map([[0, "renamed"]]));

			expect([declaration.name.text, reference.name.text, shadow.name.text]).toStrictEqual([
				"renamed",
				"renamed",
				"x",
			]);

			renameBinding(root, { name: "", binding: 1 });

			expect([declaration.name.text, reference.name.text, shadow.name.text]).toStrictEqual([
				"renamed",
				"renamed",
				"",
			]);
		});
	});

	describe("replacement ledger", () => {
		it("should retain token texts by token identity", ({ expect }) => {
			expect.assertions(3);

			const target = numberNode().token;
			const twin = numberNode().token;
			const edits = createCstEdits();

			expect(edits.tokenSlotsFor(target)).toBeUndefined();

			edits.replaceToken({ caller: "rename", slots: { text: "2" }, target });

			expect(edits.tokenSlotsFor(target)).toStrictEqual({ text: "2" });
			expect(edits.tokenSlotsFor(twin)).toBeUndefined();
		});

		it.for([
			["leading", { leading: [] }, { leading: [] }],
			["text", { text: "2" }, { text: "3" }],
			["trailing", { trailing: [] }, { trailing: [] }],
		] as const)(
			"should reject a write of an edited %s in the token",
			([slot, slots, written], { expect }) => {
				expect.assertions(2);

				const target = numberNode().token;
				const edits = createCstEdits();
				edits.replaceToken({ caller: "edit", slots, target });
				Object.assign(target, written);
				const message = `the ${slot} of token "1" was written in place after an edit replaced it`;

				expect(() => edits.tokenSlotsFor(target)).toThrow(message);
				expect(() => {
					edits.replaceToken({ caller: "edit", slots, target });
				}).toThrow(message);
			},
		);

		it("should accept a write of a slot that no edit changed", ({ expect }) => {
			expect.assertions(1);

			const target = numberNode().token;
			const edits = createCstEdits();
			edits.replaceToken({ caller: "edit", slots: { leading: [] }, target });
			owned(target).text = "3";

			expect(edits.tokenSlotsFor(target)).toStrictEqual({ leading: [] });
		});

		it("should retain replacements and callers by node identity", ({ expect }) => {
			expect.assertions(4);

			const target = numberNode();
			const edits = createCstEdits();
			const replacement = { text: "2" };

			expect(edits.replacementFor(target)).toBeUndefined();
			expect(edits.callerFor(target)).toBeUndefined();

			edits.replace({ caller: "replace", replacement, target });

			expect(edits.replacementFor(target)).toBe(replacement);
			expect(edits.callerFor(target)).toBe("replace");
		});

		it.for([false, true])("should retain removal policy %s", (preserveLeading, { expect }) => {
			expect.assertions(2);

			const target = numberNode();
			const edits = createCstEdits();
			edits.remove({ caller: "remove", preserveLeading, statement: target });

			expect(edits.replacementFor(target)).toStrictEqual({ preserveLeading, remove: true });
			expect(edits.callerFor(target)).toBe("remove");
		});

		it("should stamp generated tokens without assigning an absent host origin", ({
			expect,
		}) => {
			expect.assertions(2);

			const replacement = numberNode();
			const target = {
				body: [],
				location: numberNode().location,
				type: "Block",
			} satisfies CstBlock;
			createCstEdits().replace({ caller: "generated", replacement, target });

			expect(replacement.token.generatedBy).toBe("generated");
			expect(replacement.token.origin).toBeUndefined();
		});

		it("should anchor nested replacements while preserving an existing attribution", ({
			expect,
		}) => {
			expect.assertions(4);

			const edits = createCstEdits();
			const target = numberNode();
			owned(target.token).origin = {
				beginColumn: 3,
				beginLine: 2,
				endColumn: 4,
				endLine: 2,
			};
			const subtree = numberNode();
			const inner = numberNode();
			owned(inner.token).generatedBy = "earlier";
			edits.replace({ caller: "inner", replacement: inner, target: subtree });
			edits.replace({ caller: "outer", replacement: subtree, target });

			expect(inner.token.origin).toBe(target.token.origin);
			expect(subtree.token.origin).toBe(target.token.origin);
			expect(inner.token.generatedBy).toBe("earlier");
			expect(subtree.token.generatedBy).toBe("outer");
		});

		it("should retain an existing subtree origin and avoid marking parsed tokens as generated", ({
			expect,
		}) => {
			expect.assertions(2);

			const target = numberNode();
			owned(target.token).origin = target.location;
			const replacement = numberNode();
			const origin = { beginColumn: 8, beginLine: 4, endColumn: 9, endLine: 4 };
			owned(replacement.token).origin = origin;
			createCstEdits().replace({ caller: "outer", replacement, target });

			expect(replacement.token.origin).toBe(origin);
			expect(replacement.token.generatedBy).toBeUndefined();
		});

		it("should retain a nested text replacement without treating it as a subtree", ({
			expect,
		}) => {
			expect.assertions(2);

			const edits = createCstEdits();
			const target = numberNode();
			owned(target.token).origin = target.location;
			const subtree = numberNode();
			edits.replace({
				caller: "inner",
				replacement: { text: "inner text" },
				target: subtree,
			});
			edits.replace({ caller: "outer", replacement: subtree, target });

			expect(subtree.token.origin).toBe(target.token.origin);
			expect(edits.replacementFor(subtree)).toStrictEqual({ text: "inner text" });
		});
	});
});
