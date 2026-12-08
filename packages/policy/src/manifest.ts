// Commit manifests (ADR-0002): how code leaves a sandbox. A sandbox never
// pushes; it hands back one JSON document per commit, with the message and,
// per file, its path and mode and content, or that it is deleted. The host
// reads the manifest here, strictly, before the diff policy looks at what it
// changes (diff-policy.ts) and before anything reaches GitHub.
//
// A manifest comes from a sandbox, so from code a model wrote: it is
// untrusted input. Only plain text files are accepted, with the two modes git
// has for them; a symbolic link or a submodule cannot even be expressed. A
// path must stay inside the repository and away from git's own files on
// every system a clone might land on: no "..", no ".git" in any case or by
// its Windows short name, no characters that macOS ignores in names, no
// segment that Windows would change. Pure: no I/O, never throws.

/** The most files one commit may change. */
export const MAX_FILES_PER_MANIFEST = 100;
/** The longest file content, in characters. */
export const MAX_FILE_LENGTH = 1_000_000;
/** The longest commit message, in characters. */
const MAX_MESSAGE_LENGTH = 10_000;
/** The longest first line of a commit message, as git's conventions have it. */
const MAX_SUBJECT_LENGTH = 72;
/** The longest path, and the longest segment of one, as file systems allow. */
const MAX_PATH_LENGTH = 4096;
const MAX_SEGMENT_LENGTH = 255;

/** A regular file, or an executable one: the only modes a commit may write. */
export type FileMode = "100644" | "100755";

/** One file of a commit: written with its mode and full content, or deleted. */
export type ManifestFile =
  | { readonly path: string; readonly mode: FileMode; readonly content: string }
  | { readonly path: string; readonly deleted: true };

/** One commit, as a sandbox hands it back. */
export interface Manifest {
  readonly message: string;
  readonly files: readonly ManifestFile[];
}

/** The manifest, or the first problem with it, saying where. */
export type ManifestOutcome = { readonly ok: true; readonly value: Manifest } | { readonly ok: false; readonly error: string };

/** Modes git knows that a commit may not write, and what they are. */
const REFUSED_MODES: Readonly<Record<string, string>> = {
  "120000": "a symbolic link",
  "160000": "a submodule",
  "040000": "a folder",
};

/** Control characters; a message may still hold line breaks and tabs. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const MESSAGE_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/u;
/** Characters that are invisible, and that macOS ignores in file names: ".g\u200Cit" is ".git" there. */
const INVISIBLE = /[\p{Cf}\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u3164\ufe00-\ufe0f\uffa0]/u;

/** A problem with the manifest; caught in parseManifest and never seen outside. */
class ManifestError extends Error {}

function fail(message: string): never {
  throw new ManifestError(message);
}

/** Reads `value` as a commit manifest. Never throws. */
export function parseManifest(value: unknown): ManifestOutcome {
  try {
    return { ok: true, value: read(value) };
  } catch (error) {
    if (error instanceof ManifestError) {
      return { ok: false, error: error.message };
    }
    throw error;
  }
}

/** `value` as an object, or a refusal saying what was expected `where`. */
function record(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail(`${where} is not an object`);
  }
  return value as Record<string, unknown>;
}

function read(value: unknown): Manifest {
  const manifest = record(value, "the manifest");
  const extra = Object.keys(manifest).find((key) => key !== "message" && key !== "files");
  if (extra !== undefined) fail(`the manifest has a field it may not have: ${extra.slice(0, 40)}`);

  const message = readMessage(manifest.message);
  const files = manifest.files;
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_FILES_PER_MANIFEST) {
    fail(`files: a commit changes 1 to ${MAX_FILES_PER_MANIFEST} files`);
  }
  const parsed = files.map((file, index) => readFile(file, `files.${index}`));
  checkPathsApart(parsed);
  return { message, files: parsed };
}

function readMessage(value: unknown): string {
  if (value === undefined) fail("message: missing");
  if (typeof value !== "string") fail("message: not a string");
  if (value.length > MAX_MESSAGE_LENGTH) fail(`message: longer than ${MAX_MESSAGE_LENGTH} characters`);
  if (MESSAGE_CONTROL.test(value)) fail("message: it holds a control character");
  const subject = value.split("\n")[0] ?? "";
  if (subject.trim() === "") fail("message: the first line is empty");
  if (subject.length > MAX_SUBJECT_LENGTH) fail(`message: the first line is longer than ${MAX_SUBJECT_LENGTH} characters`);
  return value;
}

function readFile(value: unknown, where: string): ManifestFile {
  const file = record(value, where);
  const keys = Object.keys(file).sort().join(",");
  const shape = `${where}: a file is written (path, mode, content) or deleted (path, deleted: true)`;
  if (keys === "deleted,path") {
    if (file.deleted !== true) fail(shape);
    return { path: readPath(file.path, `${where}.path`), deleted: true };
  }
  if (keys !== "content,mode,path") fail(shape);

  const path = readPath(file.path, `${where}.path`);
  const mode = file.mode;
  if (mode !== "100644" && mode !== "100755") {
    const known = typeof mode === "string" ? REFUSED_MODES[mode] : undefined;
    fail(known === undefined ? `${where}.mode: only 100644 and 100755 are allowed` : `${where}.mode: ${String(mode)} is ${known}, which a commit may not add`);
  }
  const content = file.content;
  if (typeof content !== "string") fail(`${where}.content: not a string`);
  if (content.length > MAX_FILE_LENGTH) fail(`${where}.content: longer than ${MAX_FILE_LENGTH} characters`);
  return { path, mode, content };
}

/** A path inside the repository that means the same thing on Linux, macOS and Windows. */
function readPath(value: unknown, where: string): string {
  if (typeof value !== "string") fail(`${where}: not a string`);
  const problem = pathProblem(value);
  if (problem !== undefined) fail(`${where}: ${problem}`);
  return value;
}

/** What is wrong with `path`, or undefined. */
function pathProblem(path: string): string | undefined {
  if (path === "") return "the path is empty";
  if (path.length > MAX_PATH_LENGTH) return `the path is longer than ${MAX_PATH_LENGTH} characters`;
  if (CONTROL.test(path)) return "the path has a control character";
  if (path.includes("\\")) return "the path has a backslash";
  if (INVISIBLE.test(path)) return "the path has an invisible character";
  if (path.startsWith("/")) return "the path is not relative";
  for (const segment of path.split("/")) {
    if (segment === "") return "the path has an empty segment";
    if (segment === "." || segment === "..") return "the path has a . or .. segment";
    if (segment.length > MAX_SEGMENT_LENGTH) return `a segment is longer than ${MAX_SEGMENT_LENGTH} characters`;
    // ".git" in any case, and its 8.3 short name on Windows (GIT~1).
    if (segment.toLowerCase() === ".git" || /^git~\d+$/i.test(segment)) return "the path reaches into git's own folder";
    if (/[. ]$/.test(segment)) return "a segment ends with a dot or a space, which Windows drops";
  }
  return undefined;
}

/**
 * No path twice, also not in another case or Unicode form (they clash on
 * macOS and Windows), and no written file where another written file needs a
 * folder. (Deleting a file and writing into a folder of the same name is how
 * a file becomes a folder, and is fine.)
 */
function checkPathsApart(files: readonly ManifestFile[]): void {
  const seen: { readonly file: ManifestFile; readonly key: string }[] = [];
  for (const [index, file] of files.entries()) {
    const where = `files.${index}.path`;
    const key = file.path.normalize("NFC").toLowerCase();
    for (const other of seen) {
      if (key === other.key) fail(`${where}: ${file.path} appears twice`);
      if ("deleted" in file || "deleted" in other.file) continue;
      if (key.startsWith(`${other.key}/`)) fail(`${where}: ${file.path} lies inside the file ${other.file.path}`);
      if (other.key.startsWith(`${key}/`)) fail(`${where}: ${file.path} would be a file, but ${other.file.path} lies inside it`);
    }
    seen.push({ file, key });
  }
}