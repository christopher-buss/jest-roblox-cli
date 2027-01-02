import path from "node:path";
import process from "node:process";
import url from "node:url";

import { stampPluginVersion } from "./stamp-plugin-version.ts";

const PACKAGE_ROOT = path.dirname(path.dirname(url.fileURLToPath(import.meta.url)));
process.stdout.write(`stamped plugin version ${stampPluginVersion(PACKAGE_ROOT)}\n`);
