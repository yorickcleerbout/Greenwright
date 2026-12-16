// Text that comes from outside Greenwright (issues, and models' answers)
// before it is used: invisible characters removed, and, for anything posted
// on GitHub, made plain, so it cannot ping people, link, show images, or hide
// anything in the comment.

/**
 * Characters that are not visible text: control characters (but line breaks
 * and tabs), soft hyphens, zero-width characters, direction overrides, and
 * Unicode tag characters, which spell out text no reader sees but a model
 * reads. Hidden instructions in an issue are the usual way to attack an AI.
 */
const INVISIBLE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF\uFFF9-\uFFFB]|[\u{E0000}-\u{E007F}]/gu;

/** `text` with invisible characters removed, line breaks as "\n", composed characters as one (NFC). */
export function cleanText(text: string): string {
  return text.normalize("NFC").replace(/\r\n?/g, "\n").replace(INVISIBLE, "");
}

/** `text` cleaned, on one line, with runs of white space as one space. */
export function oneLine(text: string): string {
  return cleanText(text).replace(/\s+/g, " ").trim();
}

/** A zero-width space: inserted where GitHub would otherwise turn text into a mention, reference or link. */
const BREAK = "\u200B";

/**
 * `text` as plain words inside a Markdown comment on GitHub: on one line, with
 * HTML and Markdown taken literally, and with "@name" (a mention that notifies
 * someone), "#12" (a reference that links issues) and web addresses (links)
 * broken by an invisible space, so they show as written but do nothing.
 */
export function plainMarkdown(text: string): string {
  return oneLine(text)
    .replace(/[&<>]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[character] ?? character)
    .replace(/[\\`*_{}[\]()!|~]/g, "\\$&")
    .replace(/@(?=[\p{L}\p{N}_-])/gu, `@${BREAK}`)
    .replace(/#(?=[\p{L}\p{N}])/gu, `#${BREAK}`)
    .replace(/:\/\//g, `:${BREAK}//`)
    .replace(/\bwww\./giu, (match) => `${match.slice(0, 3)}${BREAK}.`);
}
