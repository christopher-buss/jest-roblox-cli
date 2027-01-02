export type {
	AstExpr,
	AstExprBinary,
	AstExprCall,
	AstExprConstantBool,
	AstExprConstantNil,
	AstExprConstantNumber,
	AstExprConstantString,
	AstExprFunction,
	AstExprGlobal,
	AstExprGroup,
	AstExprIfElse,
	AstExprIndexExpr,
	AstExprIndexName,
	AstExprInstantiate,
	AstExprInterpString,
	AstExprLocal,
	AstExprTable,
	AstExprTableItem,
	AstExprTypeAssertion,
	AstExprUnary,
	AstExprVarargs,
	AstLocal,
	AstStat,
	AstStatAssign,
	AstStatBlock,
	AstStatBreak,
	AstStatCompoundAssign,
	AstStatContinue,
	AstStatExpr,
	AstStatFor,
	AstStatForIn,
	AstStatFunction,
	AstStatIf,
	AstStatLocal,
	AstStatLocalFunction,
	AstStatRepeat,
	AstStatReturn,
	AstStatTypeAlias,
	AstStatWhile,
	BinaryOp,
	CompoundOp,
	LuauSpan,
	UnaryOp,
	Utf16Column,
	Utf16Span,
} from "./ast-types.ts";

export type {
	BuiltIndex,
	CstIndex,
	CstIndexWalker,
	CstNodeOfKind,
	TokenRange,
} from "./cst/cst-index.ts";
export { indexCst } from "./cst/cst-index.ts";
export type * from "./cst/cst.ts";
export {
	cloneLinkedTree,
	cloneTree,
	CST_NODE_KINDS,
	forEachCstNode,
	forEachToken,
	graft,
	isCstNode,
	isToken,
	someCstNode,
	tokenBounds,
	walkCst,
	writable,
} from "./cst/cst.ts";
export type {
	CstEdits,
	Removal,
	RemoveOptions,
	RenameOptions,
	ReplaceOptions,
	Replacement,
	TextReplacement,
	TokenTextOptions,
} from "./cst/edit.ts";
export { createCstEdits, renameBinding, renameBindings } from "./cst/edit.ts";
export type { CstFailure, CstParseResult, CstSuccess } from "./cst/materialize.ts";
export type { CstPosition, CstSourcemapSegment, PrintedCst, PrintOptions } from "./cst/print.ts";
export { printCst, printCstMapped } from "./cst/print.ts";
export { builtTokenBounds, forEachBuiltNode } from "./cst/tree-edits/built-walk.ts";
export type { NextTree } from "./cst/tree-edits/next-tree.ts";
export type { TokenSlots, TreeEdits } from "./cst/tree-edits/tree-edits.ts";
export { createTreeEdits } from "./cst/tree-edits/tree-edits.ts";

export type {
	LuteSpawnHost,
	LuteSpawnOptions,
	TemporaryLuauScriptOptions,
} from "./lute/spawner.ts";
export { spawnLute, writeTemporaryLuauScript } from "./lute/spawner.ts";

export type {
	CommentSpan,
	CstParseOptions,
	LuauParser,
	ParseFailure,
	ParseResult,
	ParseSuccess,
} from "./parser.ts";
export { loadLuauParser } from "./parser.ts";

export type { RequireFileSystem } from "./require/aliases.ts";
export type { InstancePath, InstanceTraversal, RequireCall } from "./require/call.ts";
export { readRequireCall } from "./require/call.ts";
export type { StringRequireResolution, StringRequireResolver } from "./require/resolver.ts";
export { createStringRequireResolver } from "./require/resolver.ts";

export type { ByteRange, SourceBytes } from "./spans/source-bytes.ts";
export {
	BYTE_CARRIAGE_RETURN,
	BYTE_LINE_FEED,
	BYTE_SPACE,
	BYTE_TAB,
	indexSourceBytes,
} from "./spans/source-bytes.ts";

export type { Utf8OffsetMap } from "./spans/utf-8-offsets.ts";

export { createUtf8OffsetMap } from "./spans/utf-8-offsets.ts";
export { decodeLuauString } from "./string-literal.ts";

export type { LuauVisitor } from "./visit.ts";
export { visitBlock, visitExpression, visitStatement } from "./visit.ts";
