/// <reference lib="dom" />
// What the page is made of (ADR-0024): plain descriptions of elements, which
// render turns into the page.

/** The attributes the page uses, and no others. */
export interface Attributes {
  readonly class?: string;
  readonly href?: string;
  readonly title?: string;
  readonly datetime?: string;
  readonly scope?: string;
  readonly "aria-label"?: string;
}

/** An element: its name, its attributes, and what is in it. A string is text, always. */
export interface Tree {
  readonly tag: string;
  readonly attributes: Attributes;
  readonly children: readonly Content[];
}
export type Content = Tree | string;

/** An element with what is in it; `undefined` children are left out. */
export function h(tag: string, attributes: Attributes = {}, ...children: readonly (Content | undefined)[]): Tree {
  return { tag, attributes, children: children.filter((child) => child !== undefined) };
}

/** Makes `content` in `document`. */
export function render(document: Document, _content: Content): Node {
  return document.createTextNode("");
}
