export function projectKey(packageName: string, project: string): string {
	return JSON.stringify([packageName, project]);
}
