// Reading a repository: its default branch, and one file on a branch. Used to
// find .greenwright/config.yml before anything is proposed.
import { z } from "zod";
import { callGitHub } from "./api.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

const Repository = z.object({ default_branch: z.string().min(1) });

/** The repository's default branch, such as "main". Never throws. */
export async function getDefaultBranch(token: string, repo: RepoRef, fetchImpl: typeof fetch = fetch): Promise<Result<string>> {
  const response = await callGitHub(fetchImpl, { method: "GET", path: `/repos/${repo.owner}/${repo.name}`, token });
  if (!response.ok) {
    return response;
  }
  if (response.value.status !== 200) {
    return { ok: false, error: `GitHub answered the repository lookup for ${repo.owner}/${repo.name} with HTTP ${response.value.status}` };
  }
  const parsed = Repository.safeParse(response.value.body);
  return parsed.success
    ? { ok: true, value: parsed.data.default_branch }
    : { ok: false, error: "GitHub's answer did not name a default branch" };
}

const FileContent = z.object({
  type: z.literal("file"),
  encoding: z.literal("base64"),
  size: z.number().int().nonnegative(),
  content: z.string(),
});

/** The largest file read this way; configs are a few hundred bytes. */
const MAX_FILE_SIZE = 65_536;

/** The text of the file at `path` on `ref`, or undefined if there is no such file. Never throws. */
export async function readRepoFile(
  token: string,
  repo: RepoRef,
  path: string,
  ref: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<string | undefined>> {
  const response = await callGitHub(fetchImpl, {
    method: "GET",
    path: `/repos/${repo.owner}/${repo.name}/contents/${path}`,
    token,
    query: { ref },
  });
  if (!response.ok) {
    return response;
  }
  if (response.value.status === 404) {
    return { ok: true, value: undefined };
  }
  if (response.value.status !== 200) {
    return { ok: false, error: `GitHub answered the request for ${path} with HTTP ${response.value.status}` };
  }
  const parsed = FileContent.safeParse(response.value.body);
  if (!parsed.success) {
    return { ok: false, error: `${path} in ${repo.owner}/${repo.name} is not a regular file` };
  }
  if (parsed.data.size > MAX_FILE_SIZE) {
    return { ok: false, error: `${path} is larger than ${MAX_FILE_SIZE} bytes` };
  }
  // GitHub wraps the base64 text in lines; Buffer ignores the line breaks.
  return { ok: true, value: Buffer.from(parsed.data.content, "base64").toString("utf8") };
}