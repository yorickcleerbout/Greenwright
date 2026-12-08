// Path patterns for protected paths (Section 8.6), with the meaning people
// know from .gitignore and CODEOWNERS:
// - "*" is any characters within one folder name, "?" exactly one;
// - "**" is any number of folders, also none;
// - a pattern without a slash matches that name in any folder ("CODEOWNERS"
//   also protects ".github/CODEOWNERS"); one with a slash is anchored at the
//   repository's root, and a leading slash changes nothing;
// - a trailing slash means the folder and everything in it ("infra/" is
//   "infra/**");
// - everything else is only itself.
// Case is ignored: on macOS and Windows, .GitHub/Workflows is the same folder
// as .github/workflows, so a pattern must protect both. Pure, never throws.

/** `text` with every character that means something in a regular expression escaped. */
function escape(text: string): string {
  return text.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

/** One folder name of a pattern as a regular expression: * and ? stay inside it. */
function segment(glob: string): string {
  return [...glob].map((character) => (character === "*" ? "[^/]*" : character === "?" ? "[^/]" : escape(character))).join("");
}

/** The regular expression for `glob`. */
function compile(glob: string): RegExp {
  const anchored = glob.includes("/");
  const segments = glob.replace(/^\/+/, "").replace(/\/+$/, "/**").split("/");
  let source = "";
  segments.forEach((part, index) => {
    const first = index === 0;
    const last = index === segments.length - 1;
    const afterAny = index > 0 && segments[index - 1] === "**";
    if (part === "**") {
      // Any folders: at the end, the folder itself and all below it.
      source += last ? (first ? ".*" : "(?:/.*)?") : first ? "(?:.*/)?" : "/(?:.*/)?";
    } else {
      source += (first || afterAny ? "" : "/") + segment(part);
    }
  });
  return new RegExp(`^${anchored ? "" : "(?:.*/)?"}${source}$`, "iu");
}

/** Whether the repository path `path` matches `glob`. */
export function matchesGlob(path: string, glob: string): boolean {
  return compile(glob).test(path);
}