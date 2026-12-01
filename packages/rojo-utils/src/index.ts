export type { FileSystem } from "./file-system.ts";
export {
	DEFAULT_ROJO_PROJECT,
	findRojoProjectFile,
	loadRojoProject,
	parseRojoProject,
	tryLoadRojoProject,
} from "./loader.ts";
export type { LoadedRojoProject, RojoProject } from "./loader.ts";
export { collectMounts, listMounts, pruneAncestors } from "./mount-collector.ts";
export type { Mount, PathClassifier, PathKind } from "./mount-collector.ts";
export {
	collectPaths,
	collectRequiredPaths,
	rebaseTreePaths,
	resolveMountPath,
} from "./mount-paths.ts";
export { mapFsPathToDataModel, mapFsRootToDataModel } from "./path-mapper.ts";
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
export { findInTree, matchNodePath } from "./tree-mapper.ts";
export type { RojoTreeNode } from "./tree-node.ts";

export { isOptionalPath, isRojoTreeNode, unwrapPath } from "./tree-node.ts";
