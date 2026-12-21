// Builds the published package, greenwright, from the workspace (ADR-0021):
// every package's code as JavaScript under lib/<package>/, with its files
// next to it, one command in bin/, the manifest, and npm-shrinkwrap.json,
// which pins every dependency an install gets to what CI tested.
//
// Each package keeps its layout, so every file a package reads at run time
// by a path relative to its own code (an agent's instructions, the agent
// loop, the proxies' sources) is found exactly where it was. The JavaScript
// is the TypeScript with its types stripped by Node itself: no compiler, no
// bundler, and the lines stay where they were, so a stack trace points at
// the same line in the source.
import { chmod, copyFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join } from "node:path";
import { rewriteWorkspaceImports } from "./imports.js";
import { releaseManifest, type WorkspacePackage } from "./manifest.js";
import { releaseShrinkwrap } from "./shrinkwrap.js";

/** What to build, and where. */
export interface BuildOptions {
  /** The workspace's root: the folder that holds packages/, README.md and LICENSE. */
  readonly root: string;
  /** A folder that does not exist yet, or is empty: the package is built there. */
  readonly out: string;
  /** The version to publish, from releaseVersion. */
  readonly version: string;
}

/** How many files were written, or why the package could not be built. */
export type BuildResult = { readonly ok: true; readonly files: number } | { readonly ok: false; readonly error: string };

/** The workspace's own tooling, never shipped. */
const NOT_SHIPPED = new Set(["release"]);
/** What a package folder holds that is not part of the package at run time. */
const LEFT_OUT = new Set(["test", "node_modules", "package.json", "tsconfig.json"]);
/** The command: Node runs it, and it starts the CLI's entry point. */
const BIN = '#!/usr/bin/env node\n// The greenwright command (the code is in lib/cli/src/main.js).\nimport "../lib/cli/src/main.js";\n';

/** A workspace package as the build needs it. */
interface Source extends WorkspacePackage {
  /** Its folder's name under packages/, and so under lib/. */
  readonly folder: string;
  readonly exports: Readonly<Record<string, string>>;
}

/**
 * Builds the package into `options.out`. Never throws: anything that goes
 * wrong (a file that cannot be read, an import with no file) is the error.
 */
export async function buildPackage(options: BuildOptions): Promise<BuildResult> {
  try {
    if (!(await isEmptyOrMissing(options.out))) {
      return { ok: false, error: `${options.out} is not empty; build into a new folder` };
    }
    const sources = await readSources(options.root);

    const manifest = releaseManifest(options.version, sources);
    if (!manifest.ok) return manifest;
    // From the lockfile CI installed and tested with: no registry is asked.
    const shrinkwrap = releaseShrinkwrap(options.version, manifest.manifest.dependencies, await readFile(join(options.root, "pnpm-lock.yaml"), "utf8"));
    if (!shrinkwrap.ok) return shrinkwrap;

    // Where each package name and subpath ("@greenwright/platform/testing") lives in the build.
    const targets: Record<string, string> = {};
    for (const source of sources) {
      for (const [subpath, target] of Object.entries(source.exports)) {
        const specifier = subpath === "." ? source.name : `${source.name}/${subpath.replace(/^\.\//, "")}`;
        targets[specifier] = `lib/${source.folder}/${javaScriptName(target.replace(/^\.\//, ""))}`;
      }
    }

    let files = 0;
    const write = async (path: string, content: string | Buffer): Promise<void> => {
      await mkdir(dirname(join(options.out, path)), { recursive: true });
      await writeFile(join(options.out, path), content);
      files += 1;
    };

    for (const source of sources) {
      const folder = join(options.root, "packages", source.folder);
      for (const file of await shippedFiles(folder)) {
        const path = `lib/${source.folder}/${file}`;
        const content = await readFile(join(folder, file));
        // Every file is shipped as it is, the TypeScript too: the proxies
        // read their own sources to run them in a container.
        await write(path, content);
        if (file.endsWith(".ts")) {
          const javaScript = javaScriptName(path);
          const rewritten = rewriteWorkspaceImports(stripTypeScriptTypes(content.toString("utf8")), javaScript, targets);
          if (!rewritten.ok) return rewritten;
          await write(javaScript, rewritten.code);
        }
      }
    }

    await write("bin/greenwright.mjs", BIN);
    await chmod(join(options.out, "bin", "greenwright.mjs"), 0o755);
    await write("package.json", `${JSON.stringify(manifest.manifest, null, 2)}\n`);
    // npm always packs npm-shrinkwrap.json, and installs a package's own
    // shrinkwrap exactly (package.json's "files" need not name it).
    await write("npm-shrinkwrap.json", `${JSON.stringify(shrinkwrap.shrinkwrap, null, 2)}\n`);
    for (const name of ["README.md", "LICENSE"]) {
      await copyFile(join(options.root, name), join(options.out, name));
      files += 1;
    }
    return { ok: true, files };
  } catch (error) {
    return { ok: false, error: `could not build the package: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** Whether `path` is missing, or an empty folder. */
async function isEmptyOrMissing(path: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isDirectory()) return false;
    return (await readdir(path)).length === 0;
  } catch {
    return true;
  }
}

/** The workspace's packages that are shipped, in a fixed order. */
async function readSources(root: string): Promise<Source[]> {
  const folders = (await readdir(join(root, "packages"), { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && !NOT_SHIPPED.has(entry.name))
    .map((entry) => entry.name)
    .sort();
  const sources: Source[] = [];
  for (const folder of folders) {
    const manifest = JSON.parse(await readFile(join(root, "packages", folder, "package.json"), "utf8")) as {
      name: string;
      dependencies?: Record<string, string>;
      exports?: Record<string, string>;
    };
    sources.push({
      folder,
      name: manifest.name,
      exports: manifest.exports ?? {},
      ...(manifest.dependencies === undefined ? {} : { dependencies: manifest.dependencies }),
    });
  }
  return sources;
}

/** Every file of a package that is shipped, relative to its folder, with "/", sorted. */
async function shippedFiles(folder: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (LEFT_OUT.has(entry.name)) continue;
    if (entry.isFile()) files.push(entry.name);
    if (entry.isDirectory()) {
      const inner = await readdir(join(folder, entry.name), { recursive: true, withFileTypes: true });
      for (const file of inner) {
        // Links are never followed: the package holds only the workspace's own files.
        if (file.isFile())
          files.push(
            join(file.parentPath, file.name)
              .slice(folder.length + 1)
              .replaceAll("\\", "/"),
          );
      }
    }
  }
  return files.sort();
}

/** "src/cli.ts" becomes "src/cli.js"; anything else keeps its name. */
function javaScriptName(path: string): string {
  return path.endsWith(".ts") ? `${path.slice(0, -3)}.js` : path;
}
