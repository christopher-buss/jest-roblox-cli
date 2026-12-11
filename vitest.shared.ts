import { ignoreEntryPoint } from "@isentinel/dev-vitest-utils/coverage";

import { type } from "arktype";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { defineConfig, type TestProjectInlineConfiguration } from "vitest/config";

const NO_PROCESS_START_SETUP = "@isentinel/dev-vitest-utils/setup/no-process-start";

/**
 * The Stryker sandboxes a mutation run makes in its project folder. A test
 * project that includes `**\/*.spec.ts` must exclude them.
 */
export const STRYKER_SANDBOXES = ".stryker-tmp/**";

const NO_DISK_WRITE_SETUP = "@isentinel/dev-vitest-utils/setup/no-disk-write";

/** Setup file that fails a test which opens a socket. */
export const NO_SOCKET_CONNECT_SETUP = "@isentinel/dev-vitest-utils/setup/no-socket-connect";

const MACHINE_BUDGET_SOURCE = resolve(
	import.meta.dirname,
	"libs/vitest-utils/src/machine-budget.ts",
);

const GLOB_SPECIAL = /[!()*+?@[\]{|}]/g;
const DRIVE_LETTER = /^[a-z](?=:)/i;

function globAnchor(directory: string): string {
	return directory
		.replaceAll("\\", "/")
		.replace(GLOB_SPECIAL, "[$&]")
		.replace(DRIVE_LETTER, (letter) => `[${letter.toUpperCase()}${letter.toLowerCase()}]`);
}

const PROJECT_GLOB = globAnchor(process.cwd());
const WORKSPACE_GLOB = globAnchor(import.meta.dirname);

const HELPER_FOLDER = /^\.\/(test\/helpers\/[^/]+)\//;

const manifestSchema = type({
	"+": "ignore",
	"exports?": {
		"[string]": type("string").or({ "+": "ignore", "source?": "string" }),
	},
});

function readHelperFolders(manifestPath: string): Array<string> {
	if (!existsSync(manifestPath)) {
		return [];
	}

	const manifest = manifestSchema(JSON.parse(readFileSync(manifestPath, "utf8")));
	if (manifest instanceof type.errors) {
		throw new Error(`Invalid manifest ${manifestPath}: ${manifest.summary}`);
	}

	const folders = Object.values(manifest.exports ?? {}).flatMap((target) => {
		const source = typeof target === "string" ? target : target.source;
		const folder = source === undefined ? undefined : HELPER_FOLDER.exec(source)?.[1];
		return folder === undefined ? [] : [folder];
	});
	return [...new Set(folders)];
}

const HELPER_FOLDERS = readHelperFolders(resolve(process.cwd(), "package.json"));

const helperCoverage =
	HELPER_FOLDERS.length === 0
		? { exclude: ["test/helpers/**"] }
		: {
				exclude: HELPER_FOLDERS.map((folder) => `${folder}/**/*.{spec,spec-d}.ts`),
				include: ["src/**/*.ts", ...HELPER_FOLDERS.map((folder) => `${folder}/**/*.ts`)],
			};

const FULL_COVERAGE = { branches: 100, functions: 100, lines: 100, statements: 100 };

/** Vitest project settings for the unit tier. */
export const unitProject = {
	extends: true,
	test: {
		name: "unit",
		deps: {
			optimizer: {
				ssr: {
					enabled: true,
					include: ["@isentinel/dev-vitest-utils > jest-extended"],
				},
			},
		},
		include: ["src/**/*.spec.ts", ...HELPER_FOLDERS.map((folder) => `${folder}/**/*.spec.ts`)],
		sequence: {
			groupOrder: 1,
		},
		setupFiles: [NO_PROCESS_START_SETUP, NO_DISK_WRITE_SETUP, NO_SOCKET_CONNECT_SETUP],
	},
} satisfies TestProjectInlineConfiguration;

/** Vitest project settings for the integration tier. */
export const integrationProject = {
	extends: true,
	test: {
		name: "integration",
		include: ["test/integration/**/*.spec.ts"],
		setupFiles: [NO_PROCESS_START_SETUP, NO_DISK_WRITE_SETUP, NO_SOCKET_CONNECT_SETUP],
		testTimeout: 5000,
	},
} satisfies TestProjectInlineConfiguration;

/** Vitest config every project's config extends. */
export const sharedConfig = defineConfig({
	environments: {
		ssr: {
			resolve: {
				conditions: ["source", "module", "node", "development|production"],
			},
		},
	},
	resolve: {
		alias: {
			$workspace: import.meta.dirname,
		},
	},
	test: {
		clearMocks: true,
		coverage: {
			...helperCoverage,
			exclude: ["src/**/*.spec-d.ts", ...helperCoverage.exclude, "package.json"],
			ignoreNode: ignoreEntryPoint,
			thresholds: FULL_COVERAGE,
		},
		forceRerunTriggers: [
			`${PROJECT_GLOB}/**/package.json`,
			`${PROJECT_GLOB}/**/{vitest,vite}.config.*`,
			`${PROJECT_GLOB}/**/{fixtures,__fixtures__}/**`,
			`${PROJECT_GLOB}/**/test/setup/**`,
			`${PROJECT_GLOB}/**/tsconfig*.json`,
			`${WORKSPACE_GLOB}/tsconfig*.json`,
			`${WORKSPACE_GLOB}/libs/vitest-utils/src/setup/**`,
			`${WORKSPACE_GLOB}/vitest.shared.ts`,
		],
		globalSetup: existsSync(MACHINE_BUDGET_SOURCE)
			? ["@isentinel/dev-vitest-utils/setup/machine-budget"]
			: [],
		isolate: false,
		maxWorkers: 4,
		pool: "threads",
		restoreMocks: true,
		setupFiles: ["@isentinel/dev-vitest-utils/setup/jest-extended"],
		slowTestThreshold: 30,
		unstubEnvs: true,
		watch: false,
	},
});
