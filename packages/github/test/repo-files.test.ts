import { describe, expect, it } from "vitest";
import { getDefaultBranch, readRepoFile } from "../src/index.js";

const SHOP = { owner: "acme", name: "shop" };

/** A stand-in for fetch that records URLs and answers with `status` and `body`. */
function fakeFetch(status: number, body: unknown) {
  const urls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    urls.push(String(input));
    return new Response(JSON.stringify(body), { status });
  };
  return { fetchImpl, urls };
}

/** What GitHub returns for a file: its text in base64, in lines of 60 characters. */
function fileAnswer(text: string) {
  const base64 = Buffer.from(text).toString("base64");
  return { type: "file", encoding: "base64", size: Buffer.byteLength(text), content: base64.replace(/(.{60})/g, "$1\n") };
}

describe("getDefaultBranch", () => {
  it("names the repository's default branch", async () => {
    const { fetchImpl, urls } = fakeFetch(200, { full_name: "acme/shop", default_branch: "main" });
    expect(await getDefaultBranch("token", SHOP, fetchImpl)).toEqual({ ok: true, value: "main" });
    expect(urls).toEqual(["https://api.github.com/repos/acme/shop"]);
  });

  it("reports a repository it cannot see", async () => {
    const { fetchImpl } = fakeFetch(404, { message: "Not Found" });
    expect(await getDefaultBranch("token", SHOP, fetchImpl)).toMatchObject({ ok: false });
  });
});

describe("readRepoFile", () => {
  it("reads a file on a branch", async () => {
    const text = "version: 1\n# a comment long enough to make GitHub wrap the base64 text over several lines\n";
    const { fetchImpl, urls } = fakeFetch(200, fileAnswer(text));

    expect(await readRepoFile("token", SHOP, ".greenwright/config.yml", "main", fetchImpl)).toEqual({ ok: true, value: text });
    expect(urls).toEqual(["https://api.github.com/repos/acme/shop/contents/.greenwright/config.yml?ref=main"]);
  });

  it("says there is no file", async () => {
    const { fetchImpl } = fakeFetch(404, { message: "Not Found" });
    expect(await readRepoFile("token", SHOP, ".greenwright/config.yml", "main", fetchImpl)).toEqual({ ok: true, value: undefined });
  });

  it.each([
    ["a directory where the file should be", [{ type: "file", name: "config.yml" }]],
    ["a symbolic link", { type: "symlink", encoding: "base64", size: 10, content: "" }],
    ["a file that is too large", { ...fileAnswer("x"), size: 65_537 }],
  ])("refuses %s", async (_description, body) => {
    const { fetchImpl } = fakeFetch(200, body);
    expect(await readRepoFile("token", SHOP, ".greenwright/config.yml", "main", fetchImpl)).toMatchObject({ ok: false });
  });
});
