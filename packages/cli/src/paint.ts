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
  const path = STATE_PATH.exec(line);
  if (path !== null) {
    const [, indent = "", issue = "", states = ""] = path;
    const painted = states.split(" → ").map((state) => style(stateFormat(state), state));
    return `${indent}${style(["cyan", "bold"], issue)}: ${painted.join(` ${style("gray", "→")} `)}`;
  }
  if (/^\s+status comment updated on #\d+$/.test(line)) {
    // Housekeeping, said after every change: there, but quiet.
    const indent = /^\s+/.exec(line)?.[0] ?? "";
    return `${indent}${style("gray", line.slice(indent.length))}`;
  }
  const agent = AGENT_LINE.exec(line);
  if (agent !== null) {
    return paintAgentLine(agent, style);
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

/** A line an agent says while it works on an issue: "    #6 build: …". */
const AGENT_LINE = /^(\s+)(#\d+) ([a-z][a-z-]*:) (.*)$/;

/** A phase's colour: red, green, and blue for refactor, the colours TDD is drawn in. */
const PHASES: Readonly<Record<string, string>> = { red: "red", green: "green", refactor: "blue" };

/**
 * An agent's line: its issue picked out, its stage dimmed, and what a reader
 * scans a build for: the phase a cycle is in (with a marker, "● red"), a
 * commit it pushed, and an attempt the verifier refused.
 */
function paintAgentLine(agent: RegExpExecArray, style: Styler): string {
  const [, indent = "", issue = "", stage = "", said = ""] = agent;
  const start = `${indent}${style(["cyan", "bold"], issue)} ${style("gray", stage)} `;
  const cycle = /^(cycle \d+ of \d+, )(red|green|refactor)(:.*)$/.exec(said);
  if (cycle !== null) {
    const [, counted = "", phase = "", rest = ""] = cycle;
    return `${start}${counted}${style([PHASES[phase] ?? "", "bold"], `● ${phase}`)}${paintParts(rest, style)}`;
  }
  const pushed = /^pushed ([0-9a-f]{7,40})(:.*)$/.exec(said);
  if (pushed !== null) {
    return `${start}${style("green", "pushed")} ${style("yellow", pushed[1] ?? "")}${paintParts(pushed[2] ?? "", style)}`;
  }
  const refused = /^(attempt \d+ refused)(.*)$/.exec(said);
  if (refused !== null) {
    return `${start}${style("yellow", refused[1] ?? "")}${paintParts(refused[2] ?? "", style)}`;
  }
  return `${start}${paintParts(said, style)}`;
}

/** Where an issue went in one poll: "    #3: build → review → awaiting-pr-approval". */
const STATE_PATH = /^(\s+)(#\d+): ([a-z][a-z-]*(?: → [a-z][a-z-]*)*)$/;

/**
 * A state's colour: stopped (failed, blocked, declined) in red; waiting for a
 * human to approve, or merged, in green, as the work is done; waiting for the
 * issue's author in yellow; cancelled in grey; working in cyan.
 */
function stateFormat(state: string): string | readonly string[] {
  if (state === "failed" || state === "blocked" || state === "declined") return ["red", "bold"];
  if (state.startsWith("awaiting-") || state === "merged" || state === "done") return ["green", "bold"];
  if (state === "needs-info") return ["yellow", "bold"];
  if (state === "cancelled") return "gray";
  return "cyan";
}
