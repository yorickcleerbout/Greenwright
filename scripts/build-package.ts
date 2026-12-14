// Builds the greenwright npm package from the workspace (ADR-0021):
//
//   pnpm release:build <tag> [folder]
//
// <tag> is the release tag, such as v0.26.0; the version is read from it and
// nowhere else. The package is built into [folder] (default dist/greenwright),
// which must be new or empty. The release workflow runs this; you can too,
// then `npm pack` the folder to see exactly what would be published.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
// The root has no workspace dependencies, so the package is imported by path.
import { buildPackage, releaseVersion } from "../packages/release/src/index.js";

const [tag = "", folder = "dist/greenwright"] = process.argv.slice(2);
const version = releaseVersion(tag);
if (!version.ok) {
  console.error(`✗ ${version.error}`);
  console.error("Usage: pnpm release:build <tag> [folder]");
  process.exit(2);
}

const root = fileURLToPath(new URL("..", import.meta.url));
const out = resolve(folder);
const built = await buildPackage({ root, out, version: version.version });
if (!built.ok) {
  console.error(`✗ ${built.error}`);
  process.exit(1);
}
console.log(`✓ Built greenwright ${version.version}${version.prerelease ? " (a prerelease)" : ""} in ${out}: ${built.files} files`);
