import { type, type Type } from "arktype";

const DEFAULT_MAX_FAILURES = 10;

/** The output formatters a run can name. */
export const FORMATTER_NAMES = ["agent", "default", "github-actions", "json"] as const;

/** An output formatter's name. */
export type FormatterName = (typeof FORMATTER_NAMES)[number];

/**
 * Config accepted after `"agent"` in a formatter entry.
 */
export interface AgentFormatterOptions {
	/**
	 * Most failures to render in full.
	 *
	 * @default 10
	 */
	maxFailures?: number;
}

/**
 * Options of the `github-actions` formatter.
 */
export interface GitHubActionsFormatterOptions {
	/**
	 * Whether to emit `::error` workflow commands for test failures.
	 *
	 * @default true
	 */
	displayAnnotations?: boolean;
	/** Configuration for the GitHub Actions Job Summary. */
	jobSummary?: Partial<JobSummaryOptions>;
}

/** A formatter name, or a `[name, options]` pair. */
export type FormatterEntry =
	| ["agent", AgentFormatterOptions]
	| ["default" | "json", Record<string, never>]
	| ["github-actions", GitHubActionsFormatterOptions]
	| FormatterName;

/** Settings of the GitHub Actions Job Summary. */
interface JobSummaryOptions {
	/**
	 * Whether to generate the summary.
	 *
	 * @default true
	 */
	enabled: boolean;
	/** Permalink settings that link test names to source lines. */
	fileLinks: {
		/**
		 * The commit SHA to use in permalink URLs.
		 *
		 * @default process.env.GITHUB_SHA
		 */
		commitHash?: string;
		/**
		 * The GitHub repository in `owner/repo` format.
		 *
		 * @default process.env.GITHUB_REPOSITORY
		 */
		repository?: string;
		/**
		 * The absolute path to the root of the repository on disk.
		 *
		 * @default process.env.GITHUB_WORKSPACE
		 */
		workspacePath?: string;
	};
	/**
	 * File path to write the summary to.
	 *
	 * @default process.env.GITHUB_STEP_SUMMARY
	 */
	outputPath: string | undefined;
}

const agentFormatterOptionsSchema = type.declare<AgentFormatterOptions>().type({
	"+": "reject",
	"maxFailures?": "number",
});

const ghFormatterOptionsSchema = type.declare<GitHubActionsFormatterOptions>().type({
	"+": "reject",
	"displayAnnotations?": "boolean",
	"jobSummary?": {
		"+": "reject",
		"enabled?": "boolean",
		"fileLinks?": {
			"+": "reject",
			"commitHash?": "string",
			"repository?": "string",
			"workspacePath?": "string",
		},
		"outputPath?": "string | undefined",
	},
});

const formatterNameSchema: Type<FormatterName> = type.enumerated(...FORMATTER_NAMES);

export const formatterEntriesSchema: Type<Array<FormatterEntry>> = formatterNameSchema
	.or(type(["'agent'", agentFormatterOptionsSchema]))
	.or(type(["'github-actions'", ghFormatterOptionsSchema]))
	.or(type(["'default' | 'json'", type({ "+": "reject" }).as<Record<string, never>>()]))
	.array();

export type TerminalFormatter =
	| { maxFailures: number; name: "agent" }
	| { name: "default" }
	| { name: "json" };

export interface FormatterSelectionInput {
	formatters?: ReadonlyArray<FormatterEntry> | undefined;
	verbose?: boolean | undefined;
}

export function selectTerminalFormatter({
	formatters = [],
	verbose = false,
}: FormatterSelectionInput): TerminalFormatter {
	const agent = findOptions(formatters, "agent");
	if (agent !== undefined && !verbose) {
		return { name: "agent", maxFailures: agent.maxFailures ?? DEFAULT_MAX_FAILURES };
	}

	if (formatters.some((entry) => entryName(entry) === "json")) {
		return { name: "json" };
	}

	return { name: "default" };
}

export function usesAgentFormatter(input: FormatterSelectionInput): boolean {
	return selectTerminalFormatter(input).name === "agent";
}

export function isDefaultHumanFormatter(
	input: FormatterSelectionInput & { silent?: boolean | undefined },
): boolean {
	return input.silent !== true && selectTerminalFormatter(input).name === "default";
}

export function findGitHubActionsOptions(
	formatters: ReadonlyArray<FormatterEntry> | undefined = [],
): GitHubActionsFormatterOptions | undefined {
	return findOptions(formatters, "github-actions");
}

function findOptions(
	formatters: ReadonlyArray<FormatterEntry>,
	name: "agent",
): AgentFormatterOptions | undefined;
function findOptions(
	formatters: ReadonlyArray<FormatterEntry>,
	name: "github-actions",
): GitHubActionsFormatterOptions | undefined;
function findOptions(
	formatters: ReadonlyArray<FormatterEntry>,
	name: "agent" | "github-actions",
): AgentFormatterOptions | GitHubActionsFormatterOptions | undefined {
	for (const entry of formatters) {
		if (entry === name) {
			return {};
		}

		if (Array.isArray(entry) && entry[0] === name) {
			return entry[1];
		}
	}

	return undefined;
}

function entryName(entry: FormatterEntry): string {
	return Array.isArray(entry) ? entry[0] : entry;
}
