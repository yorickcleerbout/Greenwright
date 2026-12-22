// @ts-check
// The program that runs inside an agent's sandbox (Section 5): the agent loop.
//
// It asks the model through the model proxy, and while the model asks for one
// of its tools, runs the tool and asks again, until the model answers. The
// reading tools list, read and search the repository's files at /workspace,
// a read-only mount. Nothing the model asks for is run as a command, and
// nothing outside the repository can be read: a path is resolved, links
// included, and refused if it leaves the repository; git's own files are
// refused too.
//
// The builder also gets writing tools (ADR-0018). They never touch the disk:
// every change is kept in memory, the reading tools see the repository with
// the changes made, and the changes leave the sandbox with the final answer,
// to become one commit manifest on the host.
//
// Plain JavaScript with Node.js built-ins only, so a stock Node.js image runs
// it as it is; the types are checked through JSDoc. It reaches the sandbox on
// stdin, with the run token and the request, and a short boot program
// (AGENT_LOOP_BOOT) imports it from there: as an argument, its text alone
// came close to the 32,767 characters Windows allows a whole command line.
// Nothing secret is ever an argument or in the environment, which
// `podman inspect` would show.

import { lstat, open, readdir, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

/** The most characters one tool answer may hold: a long file is cut, and says where it goes on. */
const MAX_ANSWER = 20_000;
/** The most lines a search answers with. */
const MAX_MATCHES = 100;
/** The most characters of one matching line that a search shows. */
const MAX_MATCH_LINE = 200;
/** The most entries a listing shows. */
const MAX_ENTRIES = 500;
/** Files larger than this are not searched; read_file reads only their start. */
const MAX_FILE_BYTES = 2 * 1024 * 1024;
/** The most files one search looks at. */
const MAX_SEARCHED_FILES = 5_000;
/** Folders a search does not enter: git's own files, and installed dependencies. */
const SKIPPED = new Set([".git", "node_modules"]);

/** The tools, as the Messages API describes them. */
export const TOOLS = [
  {
    name: "list_files",
    description: "Lists the files and folders in a folder of the repository. Folders end with /. Paths are relative to the repository's root.",
    input_schema: {
      type: "object",
      properties: { path: { type: "string", description: "The folder, relative to the repository's root. Leave out for the root." } },
      additionalProperties: false,
    },
  },
  {
    name: "read_file",
    description: "Reads a text file of the repository, with line numbers. Long files are cut; read them again from the line given.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "The file, relative to the repository's root." },
        start_line: { type: "integer", minimum: 1, description: "The first line to read. Leave out to start at line 1." },
        end_line: { type: "integer", minimum: 1, description: "The last line to read. Leave out to read to the end." },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "search",
    description: "Finds lines that contain a text, ignoring case, in the repository's files (not in node_modules). Answers with path:line: text.",
    input_schema: {
      type: "object",
      properties: {
        text: { type: "string", description: "The text to find, as written (not a pattern)." },
        path: { type: "string", description: "A folder to search in, relative to the repository's root. Leave out for the whole repository." },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
];

/** The tools that change files, for the builder only. */
export const BUILD_TOOLS = [
  {
    name: "write_file",
    description: "Writes a whole text file of the repository: creates it, or replaces all of its content. Use edit_file to change part of a file.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "The file, relative to the repository's root." },
        content: { type: "string", description: "The file's complete new content." },
      },
      required: ["path", "content"],
      additionalProperties: false,
    },
  },
  {
    name: "edit_file",
    description: "Replaces one piece of text in a file of the repository. old_text must appear exactly once in the file, as written, whitespace included.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "The file, relative to the repository's root." },
        old_text: { type: "string", description: "The text to replace; it must appear exactly once." },
        new_text: { type: "string", description: "The text to put in its place." },
      },
      required: ["path", "old_text", "new_text"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_file",
    description: "Deletes a file of the repository.",
    input_schema: {
      type: "object",
      properties: { path: { type: "string", description: "The file, relative to the repository's root." } },
      required: ["path"],
      additionalProperties: false,
    },
  },
];

/** The most files one phase may change: what one commit manifest may hold. */
const MAX_CHANGED_FILES = 100;
/** The longest content a file may be given, in characters, as for a commit manifest. */
const MAX_WRITTEN = 1_000_000;

/** @typedef {"100644" | "100755"} FileMode */
/** @typedef {{ content: string; mode: FileMode }} WrittenFile */
/**
 * The files changed so far, by path from the repository's root: written
 * (with content and mode), or deleted (null).
 * @typedef {Map<string, WrittenFile | null>} Changes
 */
/** @typedef {{ path: string; mode: FileMode; content: string } | { path: string; deleted: true }} ChangedFile */

/** No changes yet. @returns {Changes} */
export function createChanges() {
  return new Map();
}

/** @typedef {{ isError: boolean; text: string }} ToolAnswer */
/** @typedef {{ readLeft: number }} ReadBudget */
/**
 * A step of the loop: a tool it ran (with what it was about, and whether it
 * was refused), or something the model said ("say") before going on.
 * @typedef {{ tool: string; text: string; refused?: true }} Step
 */

/** A problem the model is told about; never a crash. */
class ToolError extends Error {}

/**
 * Runs the tool `name` with the model's `input` against the repository at
 * `root`, spending from `budget` what a reading tool hands back. The writing
 * tools exist only when `changes` is given, and change only it. Never
 * throws: every problem becomes an error answer the model can read.
 *
 * @param {string} root
 * @param {string} name
 * @param {unknown} input
 * @param {ReadBudget} budget
 * @param {Changes} [changes]
 * @returns {Promise<ToolAnswer>}
 */
export async function runTool(root, name, input, budget, changes) {
  const writing = changes !== undefined && BUILD_TOOLS.some((tool) => tool.name === name);
  // Writing hands nothing back to read, so a spent reading budget never keeps a builder from finishing.
  if (!writing && budget.readLeft <= 0) {
    return { isError: true, text: "The reading limit for this run is reached. Answer with what you know now." };
  }
  try {
    const args = /** @type {Record<string, unknown>} */ (typeof input === "object" && input !== null ? input : {});
    const realRoot = await realpath(root);
    const seen = changes ?? createChanges();
    let text;
    if (name === "list_files") {
      text = await listFiles(realRoot, optionalString(args, "path"), seen);
    } else if (name === "read_file") {
      text = await readFileTool(realRoot, requiredString(args, "path"), optionalLine(args, "start_line"), optionalLine(args, "end_line"), seen);
    } else if (name === "search") {
      text = await search(realRoot, requiredString(args, "text"), optionalString(args, "path"), seen);
    } else if (writing && name === "write_file") {
      return { isError: false, text: await writeFileTool(realRoot, requiredString(args, "path"), requiredString(args, "content"), seen) };
    } else if (writing && name === "edit_file") {
      return {
        isError: false,
        text: await editFileTool(realRoot, requiredString(args, "path"), requiredString(args, "old_text"), requiredString(args, "new_text"), seen),
      };
    } else if (writing && name === "delete_file") {
      return { isError: false, text: await deleteFileTool(realRoot, requiredString(args, "path"), seen) };
    } else {
      throw new ToolError(`There is no tool named ${String(name).slice(0, 50)}.`);
    }
    budget.readLeft -= text.length;
    return { isError: false, text };
  } catch (error) {
    return { isError: true, text: error instanceof ToolError ? error.message : "The tool failed." };
  }
}

/**
 * @param {Record<string, unknown>} args
 * @param {string} key
 */
function requiredString(args, key) {
  const value = args[key];
  if (typeof value !== "string") {
    throw new ToolError(`The input needs "${key}", a string.`);
  }
  return value;
}

/**
 * @param {Record<string, unknown>} args
 * @param {string} key
 */
function optionalString(args, key) {
  return args[key] === undefined ? "" : requiredString(args, key);
}

/**
 * @param {Record<string, unknown>} args
 * @param {string} key
 */
function optionalLine(args, key) {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new ToolError(`"${key}" must be a whole number of at least 1.`);
  }
  return value;
}

/**
 * The real path of `path` inside the repository at `root`, links followed;
 * refused if it leaves the repository or lies in git's own files.
 *
 * @param {string} root
 * @param {string} path
 */
async function inside(root, path) {
  const wanted = resolve(root, path);
  let real;
  try {
    real = await realpath(wanted);
  } catch {
    // Not there: still say "outside" for a path that would leave the repository.
    if (escapes(root, wanted)) throw new ToolError(`${path} is outside the repository.`);
    throw new ToolError(`There is no such file or folder: ${path}.`);
  }
  if (escapes(root, real)) {
    throw new ToolError(`${path} is outside the repository.`);
  }
  const shown = relative(root, real).split(sep).join("/");
  if (shown === ".git" || shown.startsWith(".git/")) {
    throw new ToolError("git's own files are not readable.");
  }
  return { real, shown };
}

/**
 * @param {string} root
 * @param {string} path
 */
function escapes(root, path) {
  const rel = relative(root, path);
  return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

/**
 * The key a path has among the changes: relative to the repository's root,
 * with "/", worked out from the text alone (no links followed).
 *
 * @param {string} root
 * @param {string} path
 */
function keyOf(root, path) {
  return relative(root, resolve(root, path)).split(sep).join("/");
}

/**
 * Whether `key` lies inside the folder `folder` ("" for the root).
 *
 * @param {string} key
 * @param {string} folder
 */
function under(key, folder) {
  return folder === "" || key.startsWith(`${folder}/`);
}

/**
 * @param {string} root
 * @param {string} path
 * @param {Changes} changes
 */
async function listFiles(root, path, changes) {
  const folder = keyOf(root, path);
  const written = [...changes].filter(([key, file]) => file !== null && under(key, folder) && key !== folder);
  /** @type {Set<string>} */
  const names = new Set();
  try {
    const { real, shown } = await inside(root, path);
    if (!(await stat(real)).isDirectory()) {
      throw new ToolError(`${shown} is not a folder.`);
    }
    for (const entry of await readdir(real, { withFileTypes: true })) {
      if (shown === "" && entry.name === ".git") continue;
      const key = shown === "" ? entry.name : `${shown}/${entry.name}`;
      if (changes.get(key) === null) continue;
      names.add(entry.isDirectory() ? `${entry.name}/` : entry.name);
    }
  } catch (error) {
    // A folder only the changes made: list what was written in it.
    if (written.length === 0) throw error;
  }
  for (const [key] of written) {
    const rest = folder === "" ? key : key.slice(folder.length + 1);
    const slash = rest.indexOf("/");
    names.add(slash === -1 ? rest : `${rest.slice(0, slash)}/`);
  }
  const entries = [...names].sort();
  const listed = entries.slice(0, MAX_ENTRIES);
  if (entries.length > MAX_ENTRIES) listed.push(`(and ${entries.length - MAX_ENTRIES} more)`);
  return listed.length === 0 ? "(empty)" : listed.join("\n");
}

/**
 * The text of a file, or a refusal for anything that is not text.
 *
 * @param {string} real
 * @param {string} shown
 */
async function readText(real, shown) {
  // Opened first, and measured through the handle, so the size and the kind
  // are those of what is read.
  const handle = await open(real, "r");
  try {
    const info = await handle.stat();
    if (info.isDirectory()) {
      throw new ToolError(`${shown} is a folder: list it instead.`);
    }
    const buffer = Buffer.alloc(Math.min(info.size, MAX_FILE_BYTES));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const bytes = buffer.subarray(0, bytesRead);
    if (bytes.subarray(0, 8000).includes(0)) {
      throw new ToolError(`${shown} is a binary file.`);
    }
    return bytes.toString("utf8");
  } finally {
    await handle.close();
  }
}

/**
 * The text of the file `path`, as the changes left it.
 *
 * @param {string} root
 * @param {string} path
 * @param {Changes} changes
 */
async function currentText(root, path, changes) {
  const key = keyOf(root, path);
  const changed = changes.get(key);
  if (changed === null) {
    throw new ToolError(`There is no such file or folder: ${path}.`);
  }
  if (changed !== undefined) {
    return changed.content;
  }
  const { real, shown } = await inside(root, path);
  return readText(real, shown);
}

/**
 * @param {string} root
 * @param {string} path
 * @param {number | undefined} startLine
 * @param {number | undefined} endLine
 * @param {Changes} changes
 */
async function readFileTool(root, path, startLine, endLine, changes) {
  const shown = keyOf(root, path);
  const lines = (await currentText(root, path, changes)).replace(/\n$/, "").split("\n");
  const first = startLine ?? 1;
  const last = Math.min(endLine ?? lines.length, lines.length);
  const out = [];
  let size = 0;
  for (let number = first; number <= last; number += 1) {
    const line = `${number}\t${lines[number - 1] ?? ""}`;
    if (size + line.length + 1 > MAX_ANSWER) {
      out.push(`(The file goes on: read it again from line ${number}.)`);
      break;
    }
    out.push(line);
    size += line.length + 1;
  }
  return out.length === 0 ? `(${shown} has no lines there.)` : out.join("\n");
}

/**
 * @param {string} root
 * @param {string} text
 * @param {string} path
 * @param {Changes} changes
 */
async function search(root, text, path, changes) {
  if (text.trim() === "") {
    throw new ToolError("The input needs the text to search for.");
  }
  const { real } = await inside(root, path);
  const needle = text.toLowerCase();
  /** @type {string[]} */
  const matches = [];
  let searched = 0;

  /**
   * @param {string} shown
   * @param {string} content
   */
  function look(shown, content) {
    const lines = content.split("\n");
    for (let index = 0; index < lines.length && matches.length < MAX_MATCHES; index += 1) {
      const line = lines[index] ?? "";
      if (line.toLowerCase().includes(needle)) {
        matches.push(`${shown}:${index + 1}: ${line.trim().slice(0, MAX_MATCH_LINE)}`);
      }
    }
  }

  /** @param {string} folder */
  async function walk(folder) {
    const entries = (await readdir(folder, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (matches.length >= MAX_MATCHES || searched >= MAX_SEARCHED_FILES) return;
      if (SKIPPED.has(entry.name)) continue;
      const full = join(folder, entry.name);
      // Links are not followed at all: one could lead out of the repository.
      const info = await lstat(full);
      if (info.isSymbolicLink()) continue;
      if (info.isDirectory()) {
        await walk(full);
      } else if (info.isFile() && info.size <= MAX_FILE_BYTES) {
        const shown = relative(root, full).split(sep).join("/");
        // A changed file is searched as the changes left it, below.
        if (changes.has(shown)) continue;
        searched += 1;
        let content;
        try {
          content = await readText(full, entry.name);
        } catch {
          continue;
        }
        look(shown, content);
      }
    }
  }

  if (!(await stat(real)).isDirectory()) {
    throw new ToolError("Search in a folder, not a file.");
  }
  await walk(real);
  const folder = relative(root, real).split(sep).join("/");
  for (const [key, file] of [...changes].sort(([a], [b]) => a.localeCompare(b))) {
    if (file !== null && under(key, folder) && matches.length < MAX_MATCHES) look(key, file.content);
  }
  if (matches.length === 0) return "No matches.";
  if (matches.length >= MAX_MATCHES) matches.push(`(Stopped at ${MAX_MATCHES} matches: search for something more specific.)`);
  return matches.join("\n");
}

/**
 * The key for a file the model wants to change, refused when it is not a
 * plain path inside the repository: relative, with "/" between plain names,
 * never git's own files. The host checks the manifest again, more strictly
 * (parseManifest); this only keeps the model from building on a path that
 * cannot be committed.
 *
 * @param {string} root
 * @param {string} path
 * @param {Changes} changes
 */
async function changePath(root, path, changes) {
  const segments = path.split("/");
  if (
    path === "" ||
    isAbsolute(path) ||
    /[\\\u0000-\u001f\u007f]/.test(path) ||
    segments.some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new ToolError(`${path.slice(0, 200)} is not a path inside the repository: give it from the root, like src/cart.js.`);
  }
  if (segments.some((segment) => segment.toLowerCase() === ".git")) {
    throw new ToolError("git's own files cannot be changed.");
  }
  // Every folder on the way must be a folder (on disk or made by the
  // changes), and the file itself must not be a folder or a link.
  if ([...changes].some(([key, file]) => file !== null && key.startsWith(`${path}/`))) {
    throw new ToolError(`${path} is a folder.`);
  }
  let onDisk = true;
  for (let end = 1; end <= segments.length; end += 1) {
    const key = segments.slice(0, end).join("/");
    const last = end === segments.length;
    const changed = changes.get(key);
    if (changed === null) {
      // Deleted: nothing is there any more, and nothing below it either.
      onDisk = false;
      continue;
    }
    if (changed !== undefined) {
      if (last) break;
      throw new ToolError(`${key} is a file, so ${path} cannot be inside it.`);
    }
    if (!onDisk) continue;
    let info;
    try {
      info = await lstat(join(root, ...segments.slice(0, end)));
    } catch {
      // Not on disk: neither is anything below it, but the changes may have made it.
      onDisk = false;
      continue;
    }
    if (info.isSymbolicLink()) {
      throw new ToolError(`${key} is a link: links cannot be changed or written through.`);
    }
    if (last && info.isDirectory()) {
      throw new ToolError(`${path} is a folder.`);
    }
    if (!last && !info.isDirectory()) {
      throw new ToolError(`${key} is a file, so ${path} cannot be inside it.`);
    }
  }
  return path;
}

/**
 * The mode a written file keeps: an executable file stays executable.
 *
 * @param {string} root
 * @param {string} key
 * @param {Changes} changes
 * @returns {Promise<FileMode>}
 */
async function modeOf(root, key, changes) {
  const changed = changes.get(key);
  if (changed) return changed.mode;
  try {
    const info = await lstat(join(root, ...key.split("/")));
    return info.isFile() && (info.mode & 0o111) !== 0 ? "100755" : "100644";
  } catch {
    return "100644";
  }
}

/**
 * Records `content` as the file's new content.
 *
 * @param {string} root
 * @param {string} key
 * @param {string} content
 * @param {Changes} changes
 */
async function record(root, key, content, changes) {
  if (content.length > MAX_WRITTEN) {
    throw new ToolError(`A file may hold at most ${MAX_WRITTEN} characters.`);
  }
  if (!changes.has(key) && changes.size >= MAX_CHANGED_FILES) {
    throw new ToolError(`At most ${MAX_CHANGED_FILES} files may change in one commit.`);
  }
  changes.set(key, { content, mode: await modeOf(root, key, changes) });
}

/**
 * @param {string} root
 * @param {string} path
 * @param {string} content
 * @param {Changes} changes
 */
async function writeFileTool(root, path, content, changes) {
  const key = await changePath(root, path, changes);
  await record(root, key, content, changes);
  return `Wrote ${key}.`;
}

/**
 * @param {string} root
 * @param {string} path
 * @param {string} oldText
 * @param {string} newText
 * @param {Changes} changes
 */
async function editFileTool(root, path, oldText, newText, changes) {
  const key = await changePath(root, path, changes);
  if (oldText === "") {
    throw new ToolError("old_text is empty: give the text to replace.");
  }
  const text = await currentText(root, key, changes);
  const found = text.split(oldText).length - 1;
  if (found !== 1) {
    throw new ToolError(`old_text appears ${found} times in ${key}; it must appear exactly once. Read the file and give more of it.`);
  }
  const at = text.indexOf(oldText);
  await record(root, key, text.slice(0, at) + newText + text.slice(at + oldText.length), changes);
  return `Edited ${key}.`;
}

/**
 * @param {string} root
 * @param {string} path
 * @param {Changes} changes
 */
async function deleteFileTool(root, path, changes) {
  const key = await changePath(root, path, changes);
  let onDisk = false;
  try {
    onDisk = (await lstat(join(root, ...key.split("/")))).isFile();
  } catch {
    onDisk = false;
  }
  if (onDisk && changes.get(key) !== null) {
    if (!changes.has(key) && changes.size >= MAX_CHANGED_FILES) {
      throw new ToolError(`At most ${MAX_CHANGED_FILES} files may change in one commit.`);
    }
    changes.set(key, null);
  } else if (changes.get(key)) {
    // Written by these changes only: forgetting it is deleting it.
    changes.delete(key);
  } else {
    throw new ToolError(`There is no such file: ${key}.`);
  }
  return `Deleted ${key}.`;
}

/**
 * The changes as a commit manifest's files, sorted by path. A file written
 * back exactly as it is on disk is no change, and is left out.
 *
 * @param {string} root
 * @param {Changes} changes
 * @returns {Promise<ChangedFile[]>}
 */
export async function listChanges(root, changes) {
  const realRoot = await realpath(root);
  /** @type {ChangedFile[]} */
  const files = [];
  for (const [path, file] of [...changes].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (file === null) {
      files.push({ path, deleted: true });
      continue;
    }
    let same = false;
    try {
      const real = join(realRoot, ...path.split("/"));
      same = (await readText(real, path)) === file.content && (await modeOf(realRoot, path, createChanges())) === file.mode;
    } catch {
      same = false;
    }
    if (!same) files.push({ path, mode: file.mode, content: file.content });
  }
  return files;
}

/** How many times the model may be asked in one run, unless the host asks for fewer. */
const DEFAULT_TURNS = 25;
/** The most turns any run gets, whatever the host asks for. */
const MAX_TURNS = 50;
/** How many characters the tools may hand back in one run, unless the host asks for fewer. */
const DEFAULT_READ_BUDGET = 400_000;
/** The most characters any run may read, whatever the host asks for: the whole conversation must stay under the model proxy's 1 MB. */
const MAX_READ_BUDGET = 600_000;
/** The most tool calls one turn may hold; the rest are refused. */
const MAX_CALLS_PER_TURN = 10;
/**
 * How long one answer from the model may take: longer than the model proxy
 * can take (twelve minutes: a long answer, or retries of a busy provider),
 * so a slow answer is never mistaken for an unreachable proxy.
 */
const ANSWER_TIMEOUT_MS = 15 * 60_000;

/** The most characters of one reported step. */
const MAX_STEP = 500;

/** What the model is told when its final answer holds more than the JSON object: fixed text. */
const ANSWER_AGAIN =
  "Your answer must be the JSON object the instructions ask for and nothing else: no text before or after it. Answer again with only that object.";

/** The blocks in which a model shows its reasoning: not part of its answer. */
const REASONING = new Set(["thinking", "redacted_thinking"]);

/**
 * Whether a finished answer is what every agent here is asked for: one JSON
 * object, alone or in a single json block, as the host's readJsonAnswer
 * takes it. Only the form is checked; what the object says is the host's.
 *
 * @param {unknown} content
 */
function isJsonAnswer(content) {
  if (!Array.isArray(content)) return false;
  const blocks = content.filter((block) => !REASONING.has(block?.type));
  if (blocks.length === 0 || blocks.some((block) => block?.type !== "text" || typeof block.text !== "string")) return false;
  const text = blocks
    .map((block) => block.text)
    .join("")
    .trim();
  const json = (/^```(?:json)?\n([\s\S]*)\n```$/.exec(text)?.[1] ?? text).trim();
  try {
    const value = JSON.parse(json);
    return typeof value === "object" && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
}

/** Anthropic's prompt-cache marker: the request up to and including this block may be cached for five minutes. */
const CACHE = { type: "ephemeral" };

/**
 * The request to send for one turn, with prompt-cache breakpoints. Every
 * turn of a run resends the tools, the instructions and the whole
 * conversation so far, so without caching a 40-turn build pays for its
 * opening many times over. The API caches a request's prefix up to a marked
 * block (tools first, then the instructions, then the messages) and reads
 * it back at a tenth of the input price. Four markers, the most it allows:
 * - the last tool and the instructions, which never change within a run;
 * - the end of the last user turn, so the next turn finds all of this one;
 * - the end of the user turn before it, which this turn wrote to the cache,
 *   so it is found again however many blocks the last turn added.
 * The markers go on copies: the loop's own conversation stays unmarked, so
 * old markers never pile up. A prompt shorter than the model's minimum is
 * simply not cached; nothing fails.
 *
 * @param {{ system?: unknown; tools: readonly unknown[]; messages: readonly unknown[] }} parts
 * @returns {{ system?: unknown; tools: unknown[]; messages: unknown[] }}
 */
export function withCacheBreakpoints({ system, tools, messages }) {
  const marked = [...messages];
  const users = marked.flatMap((message, index) => (/** @type {{ role?: unknown }} */ (message)?.role === "user" ? [index] : []));
  for (const index of users.slice(-2)) {
    const message = /** @type {{ content: unknown }} */ (marked[index]);
    marked[index] = { ...message, content: markLast(message.content) };
  }
  return {
    ...(system === undefined ? {} : { system: markLast(system) }),
    tools: tools.map((tool, index) => (index === tools.length - 1 ? { .../** @type {object} */ (tool), cache_control: CACHE } : tool)),
    messages: marked,
  };
}

/**
 * Content as blocks, the last one marked: a string becomes one text block.
 *
 * @param {unknown} content
 * @returns {unknown}
 */
function markLast(content) {
  if (typeof content === "string") return [{ type: "text", text: content, cache_control: CACHE }];
  if (!Array.isArray(content) || content.length === 0) return content;
  return content.map((block, index) => (index === content.length - 1 ? { ...block, cache_control: CACHE } : block));
}

/**
 * What a tool call was about, for a person: the path, or the text searched
 * for. Never what a file holds.
 *
 * @param {unknown} input
 */
function aboutCall(input) {
  const { path, text } = /** @type {{ path?: unknown; text?: unknown }} */ (typeof input === "object" && input !== null ? input : {});
  const where = typeof path === "string" ? path : "";
  if (typeof text !== "string") return where;
  return `"${text}"${where === "" ? "" : ` in ${where}`}`;
}

/**
 * The loop: asks the model, runs the tools it asks for, and asks again, until
 * it answers or the turns run out. On the last turn the tools are taken away
 * (tool_choice none), so the model must answer. A finished answer that holds
 * more than the JSON object (models like to explain what they did) gets one
 * more turn, without tools, to answer with the object alone, even after the
 * last turn. Returns what the program
 * prints: the final message with the number of turns, what the proxy said
 * when it refused, or an error word. A builder's run (`tools: "build"` in
 * the input) also has the writing tools, and its final message comes with
 * the files it changed. Never throws.
 *
 * While it works, it tells `report` each step it takes, for the person who
 * watches: a tool it ran, or what the model said along the way.
 *
 * @param {{ input: unknown; modelUrl: string; root: string; fetchImpl?: typeof fetch; report?: (step: Step) => void }} options
 * @returns {Promise<Record<string, unknown>>}
 */
export async function agentLoop({ input, modelUrl, root, fetchImpl = fetch, report }) {
  const { token, request, limits, tools } =
    /** @type {{ token: string; request: Record<string, unknown>; limits?: { maxTurns?: number; readBudget?: number }; tools?: unknown }} */ (input);
  const changes = tools === "build" ? createChanges() : undefined;
  const offered = changes === undefined ? TOOLS : [...TOOLS, ...BUILD_TOOLS];
  const maxTurns = Math.min(Math.max(1, Math.floor(limits?.maxTurns ?? DEFAULT_TURNS)), MAX_TURNS);
  const budget = { readLeft: Math.min(Math.max(0, limits?.readBudget ?? DEFAULT_READ_BUDGET), MAX_READ_BUDGET) };
  /** @type {unknown[]} */
  const messages = [.../** @type {unknown[]} */ (request.messages)];

  /** @param {Step} step */
  const tell = (step) => {
    try {
      report?.({ ...step, text: step.text.slice(0, MAX_STEP) });
    } catch {
      // Nobody is watching any more: the work goes on.
    }
  };

  let askedAgain = false;
  for (let turn = 1; turn <= maxTurns || askedAgain; turn += 1) {
    const last = turn >= maxTurns || askedAgain;
    let status;
    let body;
    try {
      const response = await fetchImpl(`${modelUrl}/v1/messages`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": token, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({
          ...request,
          ...withCacheBreakpoints({ system: request.system, tools: offered, messages }),
          ...(last ? { tool_choice: { type: "none" } } : {}),
        }),
        signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
      });
      status = response.status;
      const text = await response.text();
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    } catch {
      return { error: "unreachable" };
    }
    if (status !== 200) {
      return { status, body };
    }

    const content = /** @type {{ stop_reason?: unknown; content?: unknown }} */ (body ?? {}).content;
    if (body?.stop_reason === "end_turn" && !askedAgain && !isJsonAnswer(content)) {
      askedAgain = true;
      messages.push({ role: "assistant", content }, { role: "user", content: ANSWER_AGAIN });
      continue;
    }
    if (body?.stop_reason !== "tool_use") {
      return changes === undefined ? { status, body, turns: turn } : { status, body, turns: turn, changes: await listChanges(root, changes) };
    }
    if (last || !Array.isArray(content)) {
      return { error: "turns" };
    }

    // The model's own turn goes back unchanged (its reasoning included, as the API requires).
    messages.push({ role: "assistant", content });
    for (const block of content) {
      if (block?.type === "text" && typeof block.text === "string" && block.text.trim() !== "") tell({ tool: "say", text: block.text.trim() });
    }
    const calls = content.filter((block) => block?.type === "tool_use");
    /** @type {unknown[]} */
    const results = [];
    for (const [index, call] of calls.entries()) {
      const answer =
        index < MAX_CALLS_PER_TURN
          ? await runTool(root, String(call.name), call.input, budget, changes)
          : { isError: true, text: `At most ${MAX_CALLS_PER_TURN} tools at once: ask again.` };
      tell({ tool: String(call.name).slice(0, 50), text: aboutCall(call.input), ...(answer.isError ? { refused: true } : {}) });
      results.push({ type: "tool_result", tool_use_id: String(call.id), content: answer.text, is_error: answer.isError });
    }
    messages.push({ role: "user", content: results });
  }
  return { error: "turns" };
}

/**
 * Runs the loop as the sandbox's program does, on `input` as read from stdin
 * (the boot program takes the loop's own code out of it first), with the
 * model proxy's address and the workspace from `env`.
 * @param {unknown} input
 * @param {Record<string, string | undefined>} env
 */
export async function runAgentLoop(input, env) {
  return agentLoop({
    input,
    modelUrl: env.GREENWRIGHT_MODEL_URL ?? "",
    root: env.GREENWRIGHT_WORKSPACE ?? "/workspace",
    // Apart from the answer, which is all the program prints on stdout.
    report: (step) => process.stderr.write(`${JSON.stringify(step)}\n`),
  });
}
