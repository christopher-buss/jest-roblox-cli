import type { Token } from "../token/token.ts";
import type {
	CstAttributes,
	CstFunctionTypeArgument,
	CstGenerics,
	CstType,
	CstTypeTableItem,
} from "./cst-types.ts";
import type {
	CstExpr,
	CstFunctionBody,
	CstLocalDeclaration,
	CstNodeBase,
	CstSignature,
	CstTokenNode,
	Punctuated,
} from "./expression-types.ts";

/**
 * A concrete statement with an optional terminating semicolon.
 * @template Kind - Discriminant identifying this statement.
 */
export interface CstStatBase<Kind extends string> extends CstNodeBase<Kind> {
	/** Optional semicolon terminating the statement. */
	readonly semicolon?: Token;
}

/** Statements in one lexical block, in source order. */
export interface CstBlock extends CstNodeBase<"Block"> {
	/** Statements executed by this block or declaration. */
	readonly body: ReadonlyArray<CstStat>;
}

/** An explicit do block with its closing end token. */
export interface CstDo extends CstStatBase<"Do"> {
	/** Statements executed by this block or declaration. */
	readonly body: CstBlock;
	/** Do keyword introducing the block when recorded. */
	readonly do: Token;
	/** End keyword closing the construct. */
	readonly end: Token;
}

/** An elseif branch with its condition and statements. */
export interface CstElseIf extends CstNodeBase<"ElseIf"> {
	/** Statements executed by this block or declaration. */
	readonly body: CstBlock;
	/** Expression selecting a branch or controlling a loop. */
	readonly condition: CstExpr;
	/** Equals token introducing the assigned value or initializer. */
	readonly equals?: Token;
	/** Keyword introducing this construct. */
	readonly keyword: Token;
	/** Conditional binding visible only in this branch. */
	readonly local?: CstLocalDeclaration;
	/** Local or const keyword introducing a conditional binding. */
	readonly localKeyword?: Token;
	/** Then keyword when recorded by the parser. */
	readonly then?: Token;
}

/** An if statement with elseif and else branches. */
export interface CstIf extends CstStatBase<"If"> {
	/** Statements executed by this block or declaration. */
	readonly body: CstBlock;
	/** Expression selecting a branch or controlling a loop. */
	readonly condition: CstExpr;
	/** Else keyword when the alternate branch is present. */
	readonly else?: Token;
	/** Statements of the else branch when present. */
	readonly elseBody?: CstBlock;
	/** Elseif branches in source order. */
	readonly elseifs: ReadonlyArray<CstElseIf>;
	/** End keyword closing the construct. */
	readonly end: Token;
	/** Equals token introducing the assigned value or initializer. */
	readonly equals?: Token;
	/** If keyword introducing the first branch. */
	readonly if: Token;
	/** Conditional binding visible only in the first branch. */
	readonly local?: CstLocalDeclaration;
	/** Local or const keyword introducing a conditional binding. */
	readonly localKeyword?: Token;
	/** Then keyword when recorded by the parser. */
	readonly then?: Token;
}

/** A while loop retaining its condition and delimiters. */
export interface CstWhile extends CstStatBase<"While"> {
	/** Statements executed by this block or declaration. */
	readonly body: CstBlock;
	/** Expression selecting a branch or controlling a loop. */
	readonly condition: CstExpr;
	/** Do keyword introducing the block when recorded. */
	readonly do?: Token;
	/** End keyword closing the construct. */
	readonly end: Token;
	/** Equals token introducing the assigned value or initializer. */
	readonly equals?: Token;
	/**
	 * Conditional binding, rebound each iteration and visible only in the
	 * body.
	 */
	readonly local?: CstLocalDeclaration;
	/** Local or const keyword introducing a conditional binding. */
	readonly localKeyword?: Token;
	/** While keyword introducing the loop. */
	readonly while: Token;
}

/** A repeat loop retaining its trailing until condition. */
export interface CstRepeat extends CstStatBase<"Repeat"> {
	/** Statements executed by this block or declaration. */
	readonly body: CstBlock;
	/** Expression selecting a branch or controlling a loop. */
	readonly condition: CstExpr;
	/** Repeat keyword introducing the loop. */
	readonly repeat: Token;
	/** Until keyword introducing the terminating condition. */
	readonly until: Token;
}

/** A break statement and its keyword token. */
export interface CstBreak extends CstStatBase<"Break">, CstTokenNode<"Break"> {}

/** A continue statement and its keyword token. */
export interface CstContinue extends CstStatBase<"Continue">, CstTokenNode<"Continue"> {}

/** A return statement retaining its separated expressions. */
export interface CstReturn extends CstStatBase<"Return"> {
	/** Return keyword introducing the statement. */
	readonly keyword: Token;
	/** Returned expressions paired with their trailing separators. */
	readonly values: ReadonlyArray<Punctuated<CstExpr>>;
}

/** An expression used as a statement. */
export interface CstExprStat extends CstStatBase<"ExprStat"> {
	/** Expression executed as a statement. */
	readonly expr: CstExpr;
}

/** `keyword` is `local` or `const`. */
export interface CstLocal extends CstStatBase<"Local"> {
	/** Equals token introducing the assigned value or initializer. */
	readonly equals?: Token;
	/** Export keyword when the declaration is exported. */
	readonly export?: Token;
	/** Local or const keyword introducing the bindings. */
	readonly keyword: Token;
	/** Initializer expressions, empty for an uninitialized declaration. */
	readonly values: ReadonlyArray<Punctuated<CstExpr>>;
	/** Local declarations paired with their trailing separators. */
	readonly variables: ReadonlyArray<Punctuated<CstLocalDeclaration>>;
}

/** A numeric for loop retaining its bounds and separators. */
export interface CstFor extends CstStatBase<"For"> {
	/** Statements executed by this block or declaration. */
	readonly body: CstBlock;
	/** Do keyword introducing the block when recorded. */
	readonly do?: Token;
	/** End keyword closing the construct. */
	readonly end: Token;
	/** Equals token introducing the assigned value or initializer. */
	readonly equals: Token;
	/** For keyword introducing the loop. */
	readonly for: Token;
	/** Initial value of the numeric loop variable. */
	readonly from: CstExpr;
	/** Comma separating the initial value from the bound. */
	readonly fromComma: Token;
	/** Loop increment, absent when the default step applies. */
	readonly step?: CstExpr;
	/** Inclusive upper or lower bound of the numeric loop. */
	readonly to: CstExpr;
	/** Comma preceding the explicit loop step when present. */
	readonly toComma?: Token;
	/** Local binding for the numeric loop variable. */
	readonly variable: CstLocalDeclaration;
}

/** A generic for loop retaining bindings and iterator expressions. */
export interface CstForIn extends CstStatBase<"ForIn"> {
	/** Statements executed by this block or declaration. */
	readonly body: CstBlock;
	/** Do keyword introducing the block when recorded. */
	readonly do?: Token;
	/** End keyword closing the construct. */
	readonly end: Token;
	/** For keyword introducing the loop. */
	readonly for: Token;
	/** In keyword preceding the iterator expressions when recorded. */
	readonly in?: Token;
	/** Iterator expressions paired with their trailing separators. */
	readonly values: ReadonlyArray<Punctuated<CstExpr>>;
	/** Loop bindings paired with their trailing separators. */
	readonly variables: ReadonlyArray<Punctuated<CstLocalDeclaration>>;
}

/** An assignment retaining its separated targets and values. */
export interface CstAssign extends CstStatBase<"Assign"> {
	/** Equals token introducing the assigned value or initializer. */
	readonly equals: Token;
	/** Right-hand expressions paired with their trailing separators. */
	readonly values: ReadonlyArray<Punctuated<CstExpr>>;
	/** Assignment targets paired with their trailing separators. */
	readonly variables: ReadonlyArray<Punctuated<CstExpr>>;
}

/** A compound assignment retaining its operator token. */
export interface CstCompoundAssign extends CstStatBase<"CompoundAssign"> {
	/** Operator token connecting this node to its operand or target. */
	readonly operator: Token;
	/** Right-hand operand combined with the target. */
	readonly value: CstExpr;
	/** Expression receiving the compound assignment. */
	readonly variable: CstExpr;
}

/** A named function declaration retaining its name expression. */
export interface CstFunctionStat extends CstStatBase<"FunctionStat"> {
	/** Expression naming the global or member receiving the function. */
	readonly name: CstExpr;
	/** Attributes attached to the declaration. */
	readonly attributes?: CstAttributes;
	/** Function signature and body following the name. */
	readonly body: CstFunctionBody;
	/** Function keyword introducing the declaration. */
	readonly keyword: Token;
}

/**
 * `local` is `local` or `const`; `export function f` carries `export` instead.
 */
export interface CstLocalFunction extends CstStatBase<"LocalFunction"> {
	/** Local declaration receiving the function definition. */
	readonly name: CstLocalDeclaration;
	/** Attributes attached to the declaration. */
	readonly attributes?: CstAttributes;
	/** Function signature and body following the name. */
	readonly body: CstFunctionBody;
	/** Export keyword when the declaration is exported. */
	readonly export?: Token;
	/** Function keyword following the local, const, or export keyword. */
	readonly keyword: Token;
	/** Local or const keyword, absent on exported function declarations. */
	readonly local?: Token;
}

/** A type alias declaration retaining its annotation syntax. */
export interface CstTypeAlias extends CstStatBase<"TypeAlias"> {
	/** Name token introduced by the type alias. */
	readonly name: Token;
	/** Equals token introducing the assigned value or initializer. */
	readonly equals: Token;
	/** Export keyword when the declaration is exported. */
	readonly export?: Token;
	/** Generic type parameters attached to the declaration. */
	readonly generics?: CstGenerics;
	/** Type keyword introducing the alias. */
	readonly keyword: Token;
	/** Type annotation assigned to the alias. */
	readonly value: CstType;
}

/** A type function declaration: `type function Name(...) ... End`. */
export interface CstTypeFunctionStat extends CstStatBase<"TypeFunctionStat"> {
	/** Name token introduced by the type function. */
	readonly name: Token;
	/** Type function signature and executable body. */
	readonly body: CstFunctionBody;
	/** Export keyword when the declaration is exported. */
	readonly export?: Token;
	/** Function keyword introducing the declaration. */
	readonly function: Token;
	/** Type keyword preceding the function keyword. */
	readonly keyword: Token;
}

/** An ambient global declaration: `declare name: T`. */
export interface CstDeclareGlobal extends CstStatBase<"DeclareGlobal"> {
	/** Name token introduced by the ambient global declaration. */
	readonly name: Token;
	/** Type annotation attached to the expression or declaration. */
	readonly annotation: CstType;
	/** Colon introducing the type annotation. */
	readonly colon: Token;
	/** Declare keyword introducing the ambient declaration. */
	readonly declare: Token;
}

/** An ambient function declaration and its typed signature. */
export interface CstDeclareFunction
	extends CstSignature<CstFunctionTypeArgument>, CstStatBase<"DeclareFunction"> {
	/** Name token introduced by the ambient function declaration. */
	readonly name: Token;
	/** Attributes attached to the declaration. */
	readonly attributes?: CstAttributes;
	/** Declare keyword introducing the ambient declaration. */
	readonly declare: Token;
	/** Function keyword introducing the declaration. */
	readonly function: Token;
	/** Generic type parameters attached to the declaration. */
	readonly generics?: CstGenerics;
}

/** A method's `self` is its first parameter. */
export interface CstExternTypeMethod
	extends CstNodeBase<"ExternTypeMethod">, CstSignature<CstFunctionTypeArgument> {
	/** Method name token in the extern type body. */
	readonly name: Token;
	/** Attributes attached to the declaration. */
	readonly attributes?: CstAttributes;
	/** Function keyword introducing the declaration. */
	readonly function: Token;
}

/** An extern type: `declare extern type Name [extends Super] with ... End`. */
export interface CstDeclareExternType extends CstStatBase<"DeclareExternType"> {
	/** Name token introduced by the extern type declaration. */
	readonly name: Token;
	/** Declare keyword introducing the ambient declaration. */
	readonly declare: Token;
	/** End keyword closing the construct. */
	readonly end: Token;
	/** Extends keyword when a superclass is declared. */
	readonly extends?: Token;
	/** Extern keyword marking the type declaration. */
	readonly extern: Token;
	/** Type keyword introducing the extern type name. */
	readonly keyword: Token;
	/** Properties and methods in declaration order. */
	readonly members: ReadonlyArray<CstExternTypeMethod | CstTypeTableItem>;
	/** Name token of the extended extern type. */
	readonly super?: Token;
	/** With keyword introducing the extern type members. */
	readonly with: Token;
}

/** Every statement kind in the concrete syntax tree. */
export type CstStat =
	| CstAssign
	| CstBreak
	| CstCompoundAssign
	| CstContinue
	| CstDeclareExternType
	| CstDeclareFunction
	| CstDeclareGlobal
	| CstDo
	| CstExprStat
	| CstFor
	| CstForIn
	| CstFunctionStat
	| CstIf
	| CstLocal
	| CstLocalFunction
	| CstRepeat
	| CstReturn
	| CstTypeAlias
	| CstTypeFunctionStat
	| CstWhile;

/**
 * `eof` is an empty token at the end of the source; its leading trivia is
 * the file's tail.
 */
export interface CstRoot extends CstNodeBase<"Root"> {
	/** Statements executed by this block or declaration. */
	readonly body: CstBlock;
	/** Empty final token carrying the remaining file trivia. */
	readonly eof: Token;
}
