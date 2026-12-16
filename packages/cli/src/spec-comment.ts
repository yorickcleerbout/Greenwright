// The spec comment (Section 4.3): SPEC.md and PLAN.md, posted on the issue for
// a maintainer to read before approving, and edited in place on every
// revision. It is the issue's marked comment for the "spec" step, written by
// the App alone, so Greenwright can read the spec back from it later: for
// /wright revise now, and as the approved spec for the builder in Step 23.
// The hash proves that what is read back is exactly what was approved.
//
// Both files are written by models from someone else's issue, so they go
// inside code blocks, where nothing renders, pings or links. HTML comment
// syntax is broken with an invisible space before anything is hashed, so the
// text can never fake or hide Greenwright's own marker, and what is read
// back still hashes the same.

/** An invisible space, inserted into "<!--", "-->" and "--!>" (which ends a comment too). */
const BREAK = "\u200B";

/** GitHub refuses comments over 65,536 characters; this leaves room for the marker. */
const MAX_COMMENT_LENGTH = 65_000;

/** How many characters of the hash are shown, as in the status comment. */
const SHOWN_HASH_LENGTH = 12;

/** `markdown` with HTML comment syntax broken, so it is shown as written and does nothing. */
function withoutHtmlComments(markdown: string): string {
  return markdown.replaceAll("<!--", `<!${BREAK}--`).replaceAll("-->", `--${BREAK}>`).replaceAll("--!>", `--!${BREAK}>`);
}

/**
 * SPEC.md and PLAN.md as they are posted and hashed, and the text the spec
 * hash is taken over: SPEC.md followed by PLAN.md (ADR-0005).
 */
export function specText(spec: string, plan: string): { readonly spec: string; readonly plan: string; readonly text: string } {
  const safeSpec = withoutHtmlComments(spec);
  const safePlan = withoutHtmlComments(plan);
  return { spec: safeSpec, plan: safePlan, text: safeSpec + safePlan };
}

/** A code block's fence: backticks, more than the longest run of them inside, and at least three. */
function fenceFor(content: string): string {
  const longest = Math.max(0, ...[...content.matchAll(/`+/g)].map((match) => match[0].length));
  return "`".repeat(Math.max(3, longest + 1));
}

/** `content` (ending in a line break) in a Markdown code block. */
function codeBlock(content: string): string {
  const fence = fenceFor(content);
  return `${fence}markdown\n${content}${fence}`;
}

/**
 * The spec comment's text, without its marker (upsertMarkedComment adds it).
 * `spec` and `plan` come from specText; `specHash` is their hash.
 */
export function renderSpecComment(
  spec: string,
  plan: string,
  specHash: string,
): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly error: string } {
  const text = [
    "### Greenwright: spec and plan",
    "",
    `Spec \`${specHash.slice(0, SHOWN_HASH_LENGTH)}\`. The status comment says how to approve it or ask for changes.`,
    "",
    "#### SPEC.md",
    "",
    codeBlock(spec),
    "",
    "#### PLAN.md",
    "",
    codeBlock(plan),
  ].join("\n");
  return text.length > MAX_COMMENT_LENGTH ? { ok: false, error: "the spec and plan are too long for one GitHub comment" } : { ok: true, value: text };
}

/**
 * Exactly what renderSpecComment writes, with the marker after it. A fence is
 * longer than any run of backticks in its block, so the first line that is
 * that fence ends the block.
 */
const SPEC_COMMENT =
  /^### Greenwright: spec and plan\n\n[^\n]*\n\n#### SPEC\.md\n\n(`{3,})markdown\n([\s\S]*?\n)\1\n\n#### PLAN\.md\n\n(`{3,})markdown\n([\s\S]*?\n)\3(?:\n\n<!-- greenwright:v1 [^\n]* -->)?$/;

/**
 * SPEC.md and PLAN.md from the text of a spec comment, or undefined if it is
 * not one. The caller checks the hash before trusting what it read.
 */
export function readSpecComment(body: string): { readonly spec: string; readonly plan: string } | undefined {
  const match = SPEC_COMMENT.exec(body);
  if (match === null) {
    return undefined;
  }
  const [, , spec = "", , plan = ""] = match;
  return { spec, plan };
}
