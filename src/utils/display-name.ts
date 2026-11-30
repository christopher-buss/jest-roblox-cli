export function composeEntryDisplayName(packageName: string | undefined, project: string): string {
	return packageName === undefined || packageName === project
		? project
		: `${packageName} › ${project}`;
}
