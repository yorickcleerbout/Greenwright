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

/**
 * What is picked out inside a line, in order of preference where two could
 * start at the same place: an address, an issue's number, and the state in
 * brackets at the end of a line about an issue.
 */
const PARTS = /(?<url>https?:\/\/[^\s)]+)|(?<issue>(?<![\w#&])#\d+\b)|(?<state>\[[a-z][a-z-]*\]$)/g;

/** `line` with colours from `style`: its starting sign, the parts above, and the line watch starts with. Anything it does not know stays as it is. */
export function paint(line: string, style: Styler): string {
  const watching = /^Watching (\S+) (for .*) (\(Ctrl\+C to stop\))$/.exec(line);
  if (watching !== null) {
    // The first line of a watch: the brand, then which repository, in bold.
    return `${style(["green", "bold"], "{✓}")} Watching ${style("bold", watching[1] ?? "")} ${watching[2] ?? ""} ${style("gray", watching[3] ?? "")}`;
  }
  const sign = /^(\s*)(\S) /.exec(line);
  const format = sign === null ? undefined : SIGNS[sign[2] ?? ""];
  if (sign === null || format === undefined) {
    return paintParts(line, style);
  }
  return `${sign[1] ?? ""}${style(format, sign[2] ?? "")}${paintParts(line.slice(sign[0].length - 1), style)}`;
}

/** `text` with its addresses, issue numbers and final state picked out. */
function paintParts(text: string, style: Styler): string {
  return text.replace(PARTS, (match: string, ...rest: unknown[]) => {
    const groups = rest.at(-1) as { url?: string; issue?: string; state?: string };
    if (groups.url !== undefined) return style(["underline", "gray"], match);
    if (groups.issue !== undefined) return style(["cyan", "bold"], match);
    return style("cyan", match);
  });
}
