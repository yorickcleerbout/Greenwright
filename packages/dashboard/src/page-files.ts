// The files the page is made of (ADR-0024), read once when the server starts:
// a fixed list, so no request can name any other file. The page's TypeScript
// is served as JavaScript. The published package has that next to each file,
// stripped of its types when it was built (ADR-0021); from the sources, Node
// strips them here, as for the proxies' scripts.
import { readFile } from "node:fs/promises";

export interface PageFile {
  readonly type: string;
  readonly body: string;
}

const HTML = "text/html; charset=utf-8";
const JAVASCRIPT = "text/javascript; charset=utf-8";

/** The page's files, by the path they are served at. Throws when one cannot be read: the package is not whole. */
export async function loadPageFiles(): Promise<ReadonlyMap<string, PageFile>> {
  const text = (name: string) => readFile(new URL(`./page/${name}`, import.meta.url), "utf8");
  const files = new Map<string, PageFile>([
    ["/", { type: HTML, body: await text("index.html") }],
    ["/style.css", { type: "text/css; charset=utf-8", body: await text("style.css") }],
    ["/icon.svg", { type: "image/svg+xml", body: await text("icon.svg") }],
  ]);
  for (const name of ["main", "app", "views", "markdown", "tree"]) {
    files.set(`/${name}.js`, { type: JAVASCRIPT, body: await script(name, text) });
  }
  return files;
}

async function script(name: string, text: (name: string) => Promise<string>): Promise<string> {
  try {
    return await text(`${name}.js`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
  const { stripTypeScriptTypes } = await import("node:module");
  return stripTypeScriptTypes(await text(`${name}.ts`));
}
