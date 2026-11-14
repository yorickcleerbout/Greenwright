// The returning half of the manifest flow: the state that ties GitHub's callback to
// this run of `greenwright init`, and the check of what GitHub sends back.
import type { Result } from "./result.js";

/**
 * A fresh, unguessable state for one run of the manifest flow.
 *
 * Stub: an empty state.
 */
export function createState(): string {
  return "";
}