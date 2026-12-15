// Colours for watch and the other commands, in a terminal. The words stay
// exactly what they are without colours (the log file and a service's output
// get them plain): painting only picks out what a reader looks for first,
// such as whether a line is good news or bad, which issue it is about, and
// where a run stands. Every line it gets is already safe to print
// (printable() in terminal.ts), so the only escapes in the result are its own.

/** Styles `text` as Node's util.styleText does: one format name, or several. */
export type Styler = (format: string | readonly string[], text: string) => string;

/** The sign a line can start with, and its colour: good, bad, a warning, a retry, picked up, dropped. */
const SIGNS: Readonly<Record<string, readonly string[]>> = {
  "✓": ["green", "bold"],
  "✗": ["red", "bold"],
  "!": ["yellow", "bold"],
  "⚠": ["yellow", "bold"],
  "↻": ["cyan", "bold"],
  "+": ["green", "bold"],
  "-": ["gray"],
};

/** `line` with colours from `style`: its starting sign. Anything it does not know stays as it is. */
export function paint(line: string, style: Styler): string {
  const sign = /^(\s*)(\S) /.exec(line);
  const format = sign === null ? undefined : SIGNS[sign[2] ?? ""];
  if (sign === null || format === undefined) {
    return line;
  }
  return `${sign[1] ?? ""}${style(format, sign[2] ?? "")}${line.slice(sign[0].length - 1)}`;
}
