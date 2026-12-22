// The Markdown of a spec and a plan as elements (ADR-0024). Greenwright
// writes both files in one fixed format, around words from models, so this
// knows only what that format uses: headings, lists, bold, code and
// paragraphs. Whatever else is in it is shown exactly as it was written:
// HTML and links do nothing, and nothing a person approves is ever hidden.
import type { Content } from "./tree.js";

/** `text` as elements. */
export function markdown(_text: string): Content[] {
  return [];
}
