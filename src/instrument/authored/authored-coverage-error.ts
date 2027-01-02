/** One authored TypeScript item the emitted Luau cannot measure, and why. */
export interface AuthoredCoverageIssue {
	/** 1-based UTF-16 column where the item starts. */
	column: number;
	/** TypeScript node type of the item, for example `VariableDeclarator`. */
	construct: string;
	/** 1-based line where the item starts. */
	line: number;
	/** Path of the TypeScript source, as `coverageOwnership` declares it. */
	path: string;
	/** Why no reliable count exists, for example a missing emitted site. */
	reason: string;
}

/**
 * Thrown before tests run when a generated file holds an authored statement
 * or function with no emitted Luau site, or with one that could count it
 * twice.
 */
export class AuthoredCoverageError extends Error {
	/** Every item without a reliable count, in source order per file. */
	public readonly issues: ReadonlyArray<AuthoredCoverageIssue>;
	public override readonly name = "AuthoredCoverageError";

	constructor(issues: ReadonlyArray<AuthoredCoverageIssue>) {
		const lines = issues.map((issue) => {
			const where = `${issue.path}:${String(issue.line)}:${String(issue.column)}`;
			return `  ${where} ${issue.construct}: ${issue.reason}`;
		});
		super(
			`Authored coverage cannot count ${String(issues.length)} item(s):\n${lines.join("\n")}`,
		);
		this.issues = issues;
	}
}
