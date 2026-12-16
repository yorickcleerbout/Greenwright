import { describe, expect, it } from "vitest";
import { MAX_FILES_PER_MANIFEST, MAX_FILE_LENGTH, parseManifest } from "../src/index.js";

const MANIFEST = {
  message: "test(red): SAVE10 takes 10% off the total\n\nAC1 of the spec.",
  files: [
    { path: "test/cart.test.js", mode: "100644", content: "import { it } from 'node:test';\n" },
    { path: "scripts/release.sh", mode: "100755", content: "#!/bin/sh\necho release\n" },
    { path: "src/old.js", deleted: true },
  ],
};

/** The manifest with its first file's fields replaced by `file`. */
const withFile = (file: object) => ({ ...MANIFEST, files: [file] });

describe("parseManifest", () => {
  it("reads a commit manifest: a message, and files written with their mode or deleted", () => {
    expect(parseManifest(MANIFEST)).toEqual({ ok: true, value: MANIFEST });
  });

  it("lets a deleted file become a folder", () => {
    const manifest = {
      ...MANIFEST,
      files: [
        { path: "src", deleted: true },
        { path: "src/cart.js", mode: "100644", content: "" },
      ],
    };
    expect(parseManifest(manifest)).toEqual({ ok: true, value: manifest });
  });

  describe("refuses a manifest that is not exactly one, saying where", () => {
    it.each([
      ["something that is not an object", "a commit", "the manifest is not an object"],
      ["a field it does not know", { ...MANIFEST, author: "mallory" }, "the manifest has a field it may not have: author"],
      ["no message", { files: MANIFEST.files }, "message: missing"],
      ["an empty message", { ...MANIFEST, message: "" }, "message: the first line is empty"],
      ["a first line longer than 72 characters", { ...MANIFEST, message: "x".repeat(73) }, "message: the first line is longer than 72 characters"],
      ["a message with a carriage return", { ...MANIFEST, message: "fix\r\nthings" }, "message: it holds a control character"],
      ["a message with an escape character", { ...MANIFEST, message: "fix \u001B[31m" }, "message: it holds a control character"],
      ["a message that is too long", { ...MANIFEST, message: `fix\n\n${"x".repeat(10_000)}` }, "message: longer than 10000 characters"],
      ["no files", { ...MANIFEST, files: [] }, "files: a commit changes 1 to 100 files"],
      [
        "too many files",
        { ...MANIFEST, files: Array.from({ length: MAX_FILES_PER_MANIFEST + 1 }, (_value, index) => ({ path: `f${index}`, deleted: true })) },
        "files: a commit changes 1 to 100 files",
      ],
      [
        "a symbolic link",
        withFile({ path: "link", mode: "120000", content: "/etc/passwd" }),
        "files.0.mode: 120000 is a symbolic link, which a commit may not add",
      ],
      ["a submodule", withFile({ path: "vendor/lib", mode: "160000", content: "abc" }), "files.0.mode: 160000 is a submodule, which a commit may not add"],
      ["another mode", withFile({ path: "a", mode: "100664", content: "" }), "files.0.mode: only 100644 and 100755 are allowed"],
      ["content that is not text", withFile({ path: "a", mode: "100644", content: 42 }), "files.0.content: not a string"],
      [
        "a file that is too long",
        withFile({ path: "a", mode: "100644", content: "x".repeat(MAX_FILE_LENGTH + 1) }),
        `files.0.content: longer than ${MAX_FILE_LENGTH} characters`,
      ],
      [
        "a deletion that is not one",
        withFile({ path: "a", deleted: false }),
        "files.0: a file is written (path, mode, content) or deleted (path, deleted: true)",
      ],
      [
        "a file with both content and deleted",
        withFile({ path: "a", mode: "100644", content: "", deleted: true }),
        "files.0: a file is written (path, mode, content) or deleted (path, deleted: true)",
      ],
      [
        "the same path twice",
        { ...MANIFEST, files: [MANIFEST.files[0], { path: "test/cart.test.js", deleted: true }] },
        "files.1.path: test/cart.test.js appears twice",
      ],
      [
        "paths that differ only in case, which clash on Windows and macOS",
        { ...MANIFEST, files: [MANIFEST.files[0], { path: "Test/Cart.test.js", deleted: true }] },
        "files.1.path: Test/Cart.test.js appears twice",
      ],
      [
        "a file inside another file",
        {
          ...MANIFEST,
          files: [
            { path: "src", mode: "100644", content: "" },
            { path: "src/cart.js", mode: "100644", content: "" },
          ],
        },
        "files.1.path: src/cart.js lies inside the file src",
      ],
      [
        "a file where another needs a folder",
        {
          ...MANIFEST,
          files: [
            { path: "src/cart.js", mode: "100644", content: "" },
            { path: "src", mode: "100644", content: "" },
          ],
        },
        "files.1.path: src would be a file, but src/cart.js lies inside it",
      ],
    ])("%s", (_description, manifest, error) => {
      expect(parseManifest(manifest)).toEqual({ ok: false, error });
    });
  });

  describe("refuses a path that could leave the repository, reach git's own files, or mean something else on another system", () => {
    it.each([
      ["an empty path", "", "empty"],
      ["an absolute path", "/etc/passwd", "not relative"],
      ["a parent folder", "src/../../etc/passwd", "a . or .. segment"],
      ["a current folder", "./src/cart.js", "a . or .. segment"],
      ["an empty segment", "src//cart.js", "an empty segment"],
      ["a trailing slash", "src/", "an empty segment"],
      ["a backslash", "src\\cart.js", "a backslash"],
      ["a control character", "src/cart\n.js", "a control character"],
      ["git's own folder", ".git/hooks/pre-commit", "git's own folder"],
      ["git's own folder in other case", "sub/.GIT/config", "git's own folder"],
      ["git's folder by its Windows short name", "GIT~1/config", "git's own folder"],
      ["an invisible character, which macOS ignores in names", ".g\u200Cit/config", "an invisible character"],
      ["a segment ending in a dot, which Windows drops", "src/cart.js.", "ends with a dot or a space"],
      ["a segment ending in a space", "src /cart.js", "ends with a dot or a space"],
      ["a segment that is too long", `src/${"x".repeat(256)}`, "longer than 255 characters"],
    ])("%s", (_description, path, error) => {
      const parsed = parseManifest(withFile({ path, mode: "100644", content: "" }));
      expect(parsed).toEqual({ ok: false, error: expect.stringContaining(error) });
      expect(parsed.ok ? "" : parsed.error).toMatch(/^files\.0\.path: /);
    });
  });
});
