import type { ProjectScope } from "../config/projects/filter-projects-by-files.ts";
import { matchFilesToProjects } from "../config/projects/filter-projects-by-files.ts";
import { assertKnownProjectNames } from "../config/projects/projects.ts";

export interface ProjectSelectorInput {
	fileBase: string;
	files: ReadonlyArray<string> | undefined;
	names: ReadonlyArray<string> | undefined;
	scopes: ReadonlyArray<ProjectScope>;
}

export function selectProjectScopes({
	fileBase,
	files,
	names,
	scopes,
}: ProjectSelectorInput): Array<{ files: Array<string> | undefined; scope: ProjectScope }> {
	let selected = scopes;
	if (names !== undefined) {
		assertKnownProjectNames(
			[...names],
			new Set(scopes.map((scope) => scope.project.displayName)),
		);
		const wanted = new Set(names);
		selected = scopes.filter((scope) => wanted.has(scope.project.displayName));
	}

	if (files === undefined || files.length === 0) {
		return selected.map((scope) => ({ files: undefined, scope }));
	}

	return matchFilesToProjects({ fileBase, files, scopes: selected }).map(
		({ files: matched, scope }) => ({ files: matched.map((file) => file.absolute), scope }),
	);
}
