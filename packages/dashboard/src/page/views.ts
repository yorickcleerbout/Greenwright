// What each part of the page says (ADR-0024).
import type { IssueDetailsView, Overview } from "../source.js";
import type { Content } from "./tree.js";

/** The board: a column for each part of a run's way, and one for what is over. */
export function board(_overview: Overview, _repo?: string): Content[] {
  return [];
}
/** The same runs, one under the other. */
export function list(_overview: Overview, _repo?: string): Content[] {
  return [];
}
/** One run, stage by stage. */
export function runPanel(_issue: IssueDetailsView, _nowMs: number): Content[] {
  return [];
}
/** A run that cannot be shown, and why. */
export function problemPanel(_problem: string): Content[] {
  return [];
}
/** The figures in the page's header. */
export function facts(_overview: Overview): Content[] {
  return [];
}
/** What needs saying above the board: repositories that are not watched, or none at all. */
export function notices(_overview: Overview): Content[] {
  return [];
}
/** What to do when the page has no token, or a wrong one. */
export function tokenPage(): Content[] {
  return [];
}
/** Above a page that is no longer up to date, because nothing answers. */
export function staleNote(_sinceMs: number): Content {
  return "";
}
/** A length of time in the words a person would use: "4 min", "3 h 20 min", "2 days". */
export function duration(_ms: number): string {
  return "";
}
/** US dollars, to the cent. */
export function money(_usd: number): string {
  return "";
}
