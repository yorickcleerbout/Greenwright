/// <reference lib="dom" />
// What the page is made of (ADR-0024): plain descriptions of elements, which
// render turns into the page. This is the only code that puts anything in
// the page, and it knows no way to put markup there: titles, questions and
// reasons were written by strangers and models, and stay text.

/** The attributes the page uses, and no others. */
export interface Attributes {
  readonly class?: string;
  readonly href?: string;
  readonly title?: string;
  readonly datetime?: string;
  readonly scope?: string;
  readonly role?: string;
  readonly "aria-label"?: string;
  readonly "aria-current"?: string;
  readonly "aria-expanded"?: string;
  readonly type?: string;
  readonly tabindex?: string;
  readonly rows?: string;
  readonly maxlength?: string;
  /** Present, whatever it says, when a button cannot be used now. */
  readonly disabled?: string;
  /** Names an element for the page's own code, so it is found again after a redraw. */
  readonly "data-key"?: string;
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
export function render(document: Document, content: Content): Node {
  if (typeof content === "string") {
    return document.createTextNode(content);
  }
  const element = document.createElement(content.tag);
  for (const [name, value] of Object.entries(content.attributes) as [string, string][]) {
    if (name !== "href") {
      element.setAttribute(name, value);
    } else if (value.startsWith("https://github.com/")) {
      element.setAttribute("href", value);
      // Another tab, which cannot reach this one or learn where it came from.
      element.setAttribute("target", "_blank");
      element.setAttribute("rel", "noopener noreferrer");
    } else if (value.startsWith("#/")) {
      element.setAttribute("href", value);
    }
    // Any other address is left out: the page links to itself and to GitHub.
  }
  element.append(...content.children.map((child) => render(document, child)));
  return element;
}
