import { describe, expect, it } from "vitest";
import { cleanText, oneLine, plainMarkdown } from "../src/index.js";

const BREAK = "\u200B";

describe("cleanText", () => {
  it.each([
    [
      "Unicode tag characters, which spell text no reader sees",
      "Fix the login\u{E0049}\u{E0067}\u{E006E}\u{E006F}\u{E0072}\u{E0065} button",
      "Fix the login button",
    ],
    ["zero-width characters", "Fix the lo\u200Bgin\u200D but\uFEFFton", "Fix the login button"],
    ["direction overrides, which make text read differently than it is", "Fix the \u202Enottub\u202C login", "Fix the nottub login"],
    ["control characters, such as terminal escapes", "Fix the login\u0007\u001B[2J button", "Fix the login[2J button"],
  ])("removes %s", (_description, text, cleaned) => {
    expect(cleanText(text)).toBe(cleaned);
  });

  it("keeps what a reader sees: letters in any script, line breaks and tabs", () => {
    expect(cleanText("Zoë's 登录 button\r\nfails\twhen\rpressed")).toBe("Zoë's 登录 button\nfails\twhen\npressed");
  });
});

describe("oneLine", () => {
  it("puts text on one line, with single spaces", () => {
    expect(oneLine("  Which\n\nbrowser   do\tyou use?  ")).toBe("Which browser do you use?");
  });
});

describe("plainMarkdown", () => {
  it("breaks mentions, so nobody is notified", () => {
    expect(plainMarkdown("Ask @octocat or @acme/security")).toBe(`Ask @${BREAK}octocat or @${BREAK}acme/security`);
  });

  it("breaks issue references, so no other issue is linked", () => {
    expect(plainMarkdown("Like #12 and acme/shop#7")).toBe(`Like #${BREAK}12 and acme/shop#${BREAK}7`);
  });

  it("breaks web addresses, so nothing becomes a link", () => {
    expect(plainMarkdown("See https://evil.example/x or www.evil.example")).toBe(`See https:${BREAK}//evil.example/x or www${BREAK}.evil.example`);
  });

  it("shows HTML as text, so nothing can be hidden in a comment", () => {
    expect(plainMarkdown("<!-- greenwright:status --> <img src=x>")).toBe("&lt;\\!-- greenwright:status --&gt; &lt;img src=x&gt;");
  });

  it("shows Markdown as text: no images, links, emphasis or code", () => {
    expect(plainMarkdown("![x](https://t.example/p.png) [click](y) **bold** `code`")).toBe(
      `\\!\\[x\\]\\(https:${BREAK}//t.example/p.png\\) \\[click\\]\\(y\\) \\*\\*bold\\*\\* \\\`code\\\``,
    );
  });

  it("removes what cannot be seen, and keeps everything on one line", () => {
    expect(plainMarkdown("Which\u{E0041} browser?\n# Heading")).toBe("Which browser? # Heading");
  });
});
