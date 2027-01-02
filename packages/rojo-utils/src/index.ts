export type { FileSystem } from "./file-system-types.ts";
export {
	DEFAULT_ROJO_PROJECT,
	findRojoProjectFile,
	loadRojoProject,
	parseRojoProject,
	tryLoadRojoProject,
} from "./loader.ts";
export type { LoadedRojoProject, RojoProject } from "./loader.ts";
export { RbxPathParent } from "./rbx-path.ts";
export type { PartitionInfo, RbxPath, RelativeRbxPath } from "./rbx-path.ts";
export { createReverseMapper } from "./reverse-mapper.ts";
export type { ReverseMapper } from "./reverse-mapper.ts";
export { resolveNestedProjects, resolveNestedProjectSources } from "./rojo-tree.ts";
export type { ResolvedNestedProjectSources } from "./rojo-tree.ts";
export {
	CLIENT_SUB_EXTENSION,
	convertToLuau,
	INIT_NAME,
	JSON_EXT,
	ROJO_SCRIPT_EXTS,
	SERVER_SUB_EXTENSION,
	stripRojoExtensions,
} from "./rojo/file-paths.ts";
export type { RojoConfigFileResult, RojoResolverState } from "./rojo/resolver.ts";
export { FileRelation, NetworkType, RbxType, RojoResolver } from "./rojo/resolver.ts";
export type { RojoTree } from "./rojo/walker.ts";
export { collectMounts, listMounts, pruneAncestors } from "./tree/mount-collector.ts";
export type { Mount, PathClassifier, PathKind } from "./tree/mount-collector.ts";
export {
	collectPaths,
	collectRequiredPaths,
	rebaseTreePaths,
	resolveMountPath,
} from "./tree/mount-paths.ts";
export { mapFsPathToDataModel, mapFsRootToDataModel } from "./tree/path-mapper.ts";
export { findInTree, matchNodePath } from "./tree/tree-mapper.ts";
export type { RojoTreeNode } from "./tree/tree-node.ts";

export { isOptionalPath, isRojoTreeNode, unwrapPath } from "./tree/tree-node.ts";
