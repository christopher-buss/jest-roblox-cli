import * as path from "node:path";
import process from "node:process";

import { WORK_DIRECTORY } from "../file-system/work-directory.ts";
import { BUILD_MANIFEST_FILE } from "./manifest/build-manifest.ts";

const SHADOW_DIR = `${WORK_DIRECTORY}/coverage`;
const PLACE_DIR = `${WORK_DIRECTORY}/place`;

export interface CoverageLayout {
	buildManifestPath: string;
	manifestPath: string;
	placeDirectory: string;
	placeFile: string;
	rootPrefix: string;
	shadowRoot: string;
}

export function resolveCoverageLayout(rootDirectory: string): CoverageLayout {
	const rootPrefix =
		path.relative(process.cwd(), rootDirectory) === "" ? "" : path.resolve(rootDirectory);
	const shadowRoot = path.join(rootPrefix, SHADOW_DIR);
	const placeDirectory = path.join(rootPrefix, PLACE_DIR);
	return {
		buildManifestPath: path.join(shadowRoot, BUILD_MANIFEST_FILE),
		manifestPath: path.join(shadowRoot, "coverage-manifest.json"),
		placeDirectory,
		placeFile: path.join(placeDirectory, "game.rbxl"),
		rootPrefix,
		shadowRoot,
	};
}
