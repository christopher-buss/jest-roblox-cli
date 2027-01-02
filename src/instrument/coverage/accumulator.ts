import type { LuauSpan, Utf16Span } from "@isentinel/luau-ast/ast";

export interface SourcePosition {
	column: number;
	line: number;
}

export type MarkProbe = SourcePosition &
	(
		| { armIndex: number; branchIndex: number; flag: number; kind: "switch-default" }
		| { armIndex: number; branchIndex: number; kind: "after" }
		| { flag: number; kind: "switch-flag" | "switch-match" }
	);

export interface CollectorResult<Span extends LuauSpan = Utf16Span> {
	branches: Array<BranchInfo<Span>>;
	caseWraps: Array<WrapProbe<Span>>;
	functions: Array<FunctionInfo<Span>>;
	implicitElseProbes: Array<ImplicitElseProbe>;
	markProbes: Array<MarkProbe>;
	statements: Array<StatementInfo<Span>>;
	statementWraps: Array<StatementWrap<Span>>;
	wrapProbes: Array<WrapProbe<Span>>;
}

export interface StatementBranchArm {
	bodyFirst: SourcePosition;
	location: LuauSpan;
}

interface StatementWrap<Span extends LuauSpan> {
	exprLocation: Span;
	index: number;
}

interface StatementInfo<Span extends LuauSpan> {
	index: number;
	location: Span;
}

interface FunctionInfo<Span extends LuauSpan> {
	name: string;
	bodyFirstColumn: number;
	bodyFirstLine: number;
	index: number;
	location: Span;
}

interface BranchArmInfo<Span extends LuauSpan> {
	bodyFirstColumn: number;
	bodyFirstLine: number;
	location: Span;
}

interface BranchInfo<Span extends LuauSpan> {
	arms: Array<BranchArmInfo<Span>>;
	branchType: string;
	index: number;
}

interface ImplicitElseProbe {
	armIndex: number;
	branchIndex: number;
	endColumn: number;
	endLine: number;
}

interface WrapProbe<Span extends LuauSpan> {
	armIndex: number;
	branchIndex: number;
	exprLocation: Span;
}

interface ImplicitElse {
	ifStart: SourcePosition;
	probeEnd: SourcePosition;
}

class CoverageAccumulator {
	private readonly branches: Array<BranchInfo<LuauSpan>> = [];
	private readonly functions: Array<FunctionInfo<LuauSpan>> = [];
	private readonly implicitElseProbes: Array<ImplicitElseProbe> = [];
	private readonly statements: Array<StatementInfo<LuauSpan>> = [];
	private readonly wrapProbes: Array<WrapProbe<LuauSpan>> = [];

	private branchIndex = 1;
	private functionIndex = 1;
	private statementIndex = 1;

	public addExpressionBranch(branchType: string, armLocations: Array<LuauSpan>): void {
		const index = this.branchIndex;
		this.branchIndex++;

		this.branches.push({
			arms: armLocations.map((location) => makeWrapArm(location)),
			branchType,
			index,
		});

		for (const [offset, location] of armLocations.entries()) {
			this.wrapProbes.push({
				armIndex: offset + 1,
				branchIndex: index,
				exprLocation: { ...location },
			});
		}
	}

	public addFunction({
		name,
		location,
		start: { column, line },
	}: {
		location: LuauSpan;
		name: string;
		start: SourcePosition;
	}): void {
		this.functions.push({
			name,
			bodyFirstColumn: column,
			bodyFirstLine: line,
			index: this.functionIndex,
			location: { ...location },
		});
		this.functionIndex++;
	}

	public addStatement(location: LuauSpan): void {
		this.statements.push({ index: this.statementIndex, location: { ...location } });
		this.statementIndex++;
	}

	public addStatementBranch(arms: Array<StatementBranchArm>, implicitElse?: ImplicitElse): void {
		const index = this.branchIndex;
		this.branchIndex++;

		const branchArms = arms.map((arm) => makeStatementArm(arm));
		if (implicitElse !== undefined) {
			const { ifStart, probeEnd } = implicitElse;
			branchArms.push(makeImplicitElseArm(ifStart));
			this.implicitElseProbes.push({
				armIndex: branchArms.length,
				branchIndex: index,
				endColumn: probeEnd.column,
				endLine: probeEnd.line,
			});
		}

		this.branches.push({ arms: branchArms, branchType: "if", index });
	}

	public result(): CollectorResult<LuauSpan> {
		return {
			branches: this.branches,
			caseWraps: [],
			functions: this.functions,
			implicitElseProbes: this.implicitElseProbes,
			markProbes: [],
			statements: this.statements,
			statementWraps: [],
			wrapProbes: this.wrapProbes,
		};
	}
}

export type { CoverageAccumulator };

export function createCoverageAccumulator(): CoverageAccumulator {
	return new CoverageAccumulator();
}

function makeWrapArm(location: LuauSpan): BranchArmInfo<LuauSpan> {
	return { bodyFirstColumn: 0, bodyFirstLine: 0, location: { ...location } };
}

function makeStatementArm({ bodyFirst, location }: StatementBranchArm): BranchArmInfo<LuauSpan> {
	return {
		bodyFirstColumn: bodyFirst.column,
		bodyFirstLine: bodyFirst.line,
		location: { ...location },
	};
}

function makeImplicitElseArm({ column, line }: SourcePosition): BranchArmInfo<LuauSpan> {
	return {
		bodyFirstColumn: 0,
		bodyFirstLine: 0,
		location: { beginColumn: column, beginLine: line, endColumn: column, endLine: line },
	};
}
