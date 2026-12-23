// Just enough of a browser's document for the page's code, which only ever
// makes elements, texts and attributes. Anything that would read text as
// markup is not there at all: using it fails the test.

export class FakeNode {
  children: FakeNode[] = [];
  scrollTop = 0;
  clientHeight = 100;
  inert = false;
  /** A select's choice, or what is typed in a field, and where the cursor is in it. */
  value = "";
  selectionStart = 0;
  selectionEnd = 0;
  setSelectionRange(start: number, end: number): void {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
  private readonly listeners = new Map<string, () => void>();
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
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  addEventListener(name: string, listener: () => void): void {
    this.listeners.set(name, listener);
  }
  /** Every line of a log is 20 high. */
  get scrollHeight(): number {
    return Math.max(this.clientHeight, this.children.length * 20);
  }
  /** What a person does to it: "click", "change" after choosing, "input" after typing, or "scroll". */
  fire(name: string): void {
    this.listeners.get(name)?.();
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
  readonly documentElement = new FakeNode("html");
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
