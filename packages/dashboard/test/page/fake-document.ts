// Just enough of a browser's document for the page's code, which only ever
// makes elements, texts and attributes. Anything that would read text as
// markup is not there at all: using it fails the test.

export class FakeNode {
  children: FakeNode[] = [];
  readonly attributes = new Map<string, string>();
  constructor(
    readonly tag: string,
    readonly text = "",
    private readonly page?: FakeDocument,
  ) {}
  append(...nodes: FakeNode[]): void {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes: FakeNode[]): void {
    this.children = nodes;
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  focus(): void {
    if (this.page !== undefined) this.page.activeElement = this;
  }
  /** The elements named `tag` inside this one, in order. */
  querySelectorAll(tag: string): FakeNode[] {
    return this.children.flatMap((child) => [...(child.tag === tag ? [child] : []), ...child.querySelectorAll(tag)]);
  }
  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join("");
  }
}

export class FakeDocument {
  title = "";
  hidden = false;
  activeElement: FakeNode | null = null;
  readonly byId = new Map<string, FakeNode>();
  createElement(tag: string): FakeNode {
    return new FakeNode(tag, "", this);
  }
  createTextNode(text: string): FakeNode {
    return new FakeNode("#text", text);
  }
  getElementById(id: string): FakeNode | null {
    return this.byId.get(id) ?? null;
  }
}
