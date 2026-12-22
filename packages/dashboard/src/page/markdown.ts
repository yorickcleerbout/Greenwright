// The Markdown of a spec and a plan as elements (ADR-0024). Greenwright
// writes both files in one fixed format, around words from models, so this
// knows only what that format uses: headings, lists, bold, code and
// paragraphs. Whatever else is in it is shown exactly as it was written:
// HTML and links do nothing, and nothing a person approves is ever hidden.
import { h, type Content, type Tree } from "./tree.js";

const FENCE = /^(`{3,})[\w-]*$/;
const HEADING = /^(#{1,5}) (.+)$/;
/** A list item's mark: a dash, or a number that is shown as it is. */
const ITEM = /^(-|\d{1,4}\.) (.*)$/;
/** Code between equal runs of backticks, or bold; the two things that mean something inside a line. */
const INLINE = /(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)|\*\*(?=\S)([^\n]{1,2000}?)(?<=\S)\*\*/g;
/** How deep lists go into each other; deeper ones are shown as written. */
const MAX_DEPTH = 6;

/** `text` as elements. */
export function markdown(text: string): Content[] {
  return blocks(text.split("\n"), 0);
}

function blocks(lines: readonly string[], depth: number): Tree[] {
  const found: Tree[] = [];
  let at = 0;
  while (at < lines.length) {
    const line = lines[at] ?? "";
    const fence = FENCE.exec(line)?.[1];
    const heading = HEADING.exec(line);
    if (line.trim() === "") {
      at += 1;
    } else if (fence !== undefined) {
      // One that is never closed goes on to the end, so nothing of it is lost.
      const end = lines.indexOf(fence, at + 1);
      const code = lines.slice(at + 1, end === -1 ? lines.length : end);
      found.push(h("div", { class: "code" }, h("code", {}, code.join("\n"))));
      at = end === -1 ? lines.length : end + 1;
    } else if (heading !== null) {
      // The run's title is the panel's first heading; the file's own come under it.
      found.push(h(`h${(heading[1] ?? "").length + 1}`, {}, ...inline(heading[2] ?? "")));
      at += 1;
    } else if (startsItem(line, depth)) {
      const [list, next] = listAt(lines, at, depth);
      found.push(list);
      at = next;
    } else {
      const start = at;
      at += 1;
      while (at < lines.length && !startsBlock(lines[at] ?? "", depth)) at += 1;
      found.push(h("p", {}, ...inline(lines.slice(start, at).join("\n"))));
    }
  }
  return found;
}

const startsItem = (line: string, depth: number): boolean => depth < MAX_DEPTH && ITEM.test(line);
const startsBlock = (line: string, depth: number): boolean => line.trim() === "" || FENCE.test(line) || HEADING.test(line) || startsItem(line, depth);

/** The list that starts at `at`: each item with the indented lines under it, and the line after the list. */
function listAt(lines: readonly string[], start: number, depth: number): [Tree, number] {
  const numbered = !(lines[start] ?? "").startsWith("-");
  const items: Tree[] = [];
  let at = start;
  while (at < lines.length) {
    const [, mark = "", first = ""] = ITEM.exec(lines[at] ?? "") ?? [];
    if (mark === "" || (mark === "-") === numbered) break;
    const own: string[] = [];
    at += 1;
    while (at < lines.length && /^ {2,}\S/.test(lines[at] ?? "")) {
      own.push(lines[at] ?? "");
      at += 1;
    }
    const content = itemContent(first, own, depth);
    items.push(numbered ? h("li", {}, h("span", { class: "number" }, mark), h("div", {}, ...content)) : h("li", {}, ...content));
  }
  return [h(numbered ? "ol" : "ul", {}, ...items), at];
}

/** What an item says: its own words, on as many lines as they take, and then the lists and code under it. */
function itemContent(first: string, under: readonly string[], depth: number): Content[] {
  const indent = Math.min(...under.map((line) => line.search(/\S/)));
  const lines = under.map((line) => line.slice(indent));
  const next = lines.findIndex((line) => startsBlock(line, depth + 1));
  const words = next === -1 ? lines : lines.slice(0, next);
  return [...inline([first, ...words].join("\n")), ...(next === -1 ? [] : blocks(lines.slice(next), depth + 1))];
}

function inline(text: string): Content[] {
  const parts: Content[] = [];
  let from = 0;
  for (const match of text.matchAll(INLINE)) {
    const [whole, , code, bold] = match;
    if (match.index > from) parts.push(text.slice(from, match.index));
    parts.push(code !== undefined ? h("code", {}, code) : h("strong", {}, ...inline(bold ?? "")));
    from = match.index + whole.length;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}
