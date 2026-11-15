// Printing text that someone else wrote. Issue titles come from anyone who can
// open an issue, and a terminal treats some characters as commands: they can
// clear the screen, move the cursor, fake earlier output, or even set the
// clipboard. Such text is made harmless before it is printed.

/**
 * `text` with every character a terminal could act on replaced by "�", and
 * shortened to `maxLength` characters.
 *
 * Stub: returns the text unchanged.
 */
export function printable(text: string, _maxLength = 120): string {
  return text;
}