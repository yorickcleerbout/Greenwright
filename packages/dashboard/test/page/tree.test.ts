import { describe, expect, it } from "vitest";
import { h, render } from "../../src/page/tree.js";
import { FakeDocument, type FakeNode } from "./fake-document.js";

const made = (content: Parameters<typeof render>[1]) => render(new FakeDocument() as unknown as Document, content) as unknown as FakeNode;

describe("render (ADR-0024: strangers' text is only ever text)", () => {
  it("makes the elements described, with their attributes, and every string as text, whatever it looks like", () => {
    const hostile = '<img src=x onerror="alert(1)"></a><script>alert(2)</script>';
    const node = made(h("p", { class: "title" }, "Issue: ", h("a", { href: "#/acme/shop/7", title: hostile }, hostile), undefined));
    expect(node.tag).toBe("p");
    expect(node.getAttribute("class")).toBe("title");
    expect(node.children.map((child) => child.tag)).toEqual(["#text", "a"]);
    const [link] = node.querySelectorAll("a");
    expect(link?.children.map(({ tag, text }) => ({ tag, text }))).toEqual([{ tag: "#text", text: hostile }]);
    expect(link?.getAttribute("title")).toBe(hostile);
    expect(link?.getAttribute("href")).toBe("#/acme/shop/7");
  });

  it("opens GitHub in a tab that knows nothing of this one, and refuses a link to anywhere else", () => {
    const github = made(h("a", { href: "https://github.com/acme/shop/pull/31" }, "Pull request #31"));
    expect(Object.fromEntries(github.attributes)).toEqual({ href: "https://github.com/acme/shop/pull/31", target: "_blank", rel: "noopener noreferrer" });
    for (const href of [
      "javascript:alert(1)",
      "https://github.com.evil.example/",
      "https://evil.example/",
      "//evil.example",
      "data:text/html,x",
      "/api/overview",
    ]) {
      const link = made(h("a", { href }, "x"));
      expect(link.tag).toBe("a");
      expect(link.getAttribute("href")).toBeNull();
    }
  });
});
