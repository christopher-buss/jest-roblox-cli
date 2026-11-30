import { Buffer } from "node:buffer";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

export const ISTANBUL_HTML_ASSETS_ID = "virtual:istanbul-html-assets";

const ASSET_DIRECTORIES = {
	"html": ["lib/html/assets", "lib/html/assets/vendor"],
	"html-spa": ["lib/html-spa/assets"],
};

export function buildIstanbulHtmlAssetsModule() {
	// Istanbul's html reporters copy assets from `__dirname/assets`, which the
	// standalone binary lacks (jest-roblox-cli#6).
	const require = createRequire(import.meta.url);
	const packageRoot = path.dirname(require.resolve("istanbul-reports/package.json"));

	const groups = Object.fromEntries(
		Object.entries(ASSET_DIRECTORIES).map(([reporter, directories]) => [
			reporter,
			directories.flatMap((directory) => readAssets(path.join(packageRoot, directory))),
		]),
	);

	return `export default ${JSON.stringify(groups)};`;
}

function readAssets(directory) {
	return readdirSync(directory)
		.filter((name) => statSync(path.join(directory, name)).isFile())
		.map((name) => {
			const content = readFileSync(path.join(directory, name));
			const text = content.toString("utf-8");
			return Buffer.from(text).equals(content)
				? { name, text }
				: { name, base64: content.toString("base64") };
		});
}
