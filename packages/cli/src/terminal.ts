// Printing text that someone else wrote. Issue titles come from anyone who can
// open an issue, and a terminal treats some characters as commands: they can
// clear the screen, move the cursor, fake earlier output, or even set the
// clipboard. Such text is made harmless before it is printed.

/**
 * Characters a terminal (or a reader) can be fooled by:
 * - C0 controls (U+0000 to U+001F), including ESC, which starts most terminal commands,
 *   and newlines, which could fake extra lines of output;
 * - DEL (U+007F) and the C1 controls (U+0080 to U+009F), some of which start
 *   terminal commands on their own;
 * - Unicode's invisible direction overrides (U+202A to U+202E, U+2066 to U+2069),
 *   which can make text display in a different order than it is written.
 */
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

/**
 * `text` with every character a terminal could act on replaced by "�", and
 * shortened to `maxLength` characters.
 */
export function printable(text: string, maxLength = 120): string {
  // Array.from splits by code point, so shortening never cuts an emoji in half.
  const characters = Array.from(text.replace(UNSAFE, "\uFFFD"));
  return characters.length > maxLength ? `${characters.slice(0, maxLength - 1).join("")}…` : characters.join("");
}
