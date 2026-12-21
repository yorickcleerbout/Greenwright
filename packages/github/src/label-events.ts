// The labels added to an issue since a cursor: where Greenwright reads the
// action labels that steer a run (ADR-0023), as it reads commands from
// comments (ADR-0013).
import { z } from "zod";
import type { CommentCursor } from "./comments.js";
import { readPages } from "./pages.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** One label added to an issue: which, by whom ("ghost" for a deleted account), and when, as GitHub says. */
export interface LabelEvent {
  readonly id: number;
  readonly label: string;
  readonly actor: string;
  readonly createdAt: string;
}

/** An event as GitHub lists it: only labelled events carry a label. */
const IssueEvent = z.object({
  id: z.number().int().positive(),
  event: z.string(),
  // null when the account was deleted.
  actor: z.object({ login: z.string() }).nullable().optional(),
  label: z.object({ name: z.string() }).optional(),
  created_at: z.iso.datetime({ offset: true }),
});

/**
 * The labels added to the issue after `cursor` (a later event id, at or after
 * its time), oldest first. The token needs issues: read. Never throws.
 */
export async function listNewLabelEvents(
  token: string,
  repo: RepoRef,
  issue: number,
  cursor: CommentCursor,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<readonly LabelEvent[]>> {
  const where = `${repo.owner}/${repo.name}#${issue}`;
  // Every page: events come oldest first, so the newest ones are on the last.
  const response = await readPages(fetchImpl, { method: "GET", path: `/repos/${repo.owner}/${repo.name}/issues/${issue}/events`, token });
  if (!response.ok) {
    return response;
  }
  if (response.value.status !== 200) {
    return { ok: false, error: `GitHub answered the event list for ${where} with HTTP ${response.value.status}` };
  }
  const parsed = z.array(IssueEvent).safeParse(response.value.items);
  if (!parsed.success) {
    return { ok: false, error: `GitHub's answer for ${where} was not a list of events` };
  }
  const since = Date.parse(cursor.since);
  const added = parsed.data
    .filter((event) => event.event === "labeled" && event.label !== undefined && event.id > cursor.afterId && Date.parse(event.created_at) >= since)
    .sort((a, b) => a.id - b.id)
    .map((event) => ({ id: event.id, label: event.label?.name ?? "", actor: event.actor?.login ?? "ghost", createdAt: event.created_at }));
  return { ok: true, value: added };
}
