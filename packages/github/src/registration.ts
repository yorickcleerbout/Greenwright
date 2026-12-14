// The two pieces of the browser step: where to send the manifest, and the page that sends it.
import { createHash } from "node:crypto";
import type { GitHubAppManifest } from "./manifest.js";
import type { Result } from "./result.js";

/** Who will own the App: the signed-in user, or one of their organizations. */
export type AppOwner = { readonly kind: "user" } | { readonly kind: "organization"; readonly name: string };


/** GitHub's rules for account names: letters, digits and single hyphens, at most 39 characters. */
const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

/** Whether `name` follows GitHub's rules for user and organization names. */
export function isGitHubLogin(name: string): boolean {
  return GITHUB_LOGIN.test(name);
}

/** GitHub's "new App from a manifest" address for the owner, with the state attached. */
export function registrationUrl(owner: AppOwner, state: string): Result<string> {
  // The organization name becomes part of the URL path, so only valid names get there:
  // a name like "../../evil" must never be able to change which page the browser opens.
  if (owner.kind === "organization" && !isGitHubLogin(owner.name)) {
    return { ok: false, error: `"${owner.name}" is not a valid GitHub organization name` };
  }

  const path = owner.kind === "user" ? "/settings/apps/new" : `/organizations/${owner.name}/settings/apps/new`;
  const url = new URL(path, "https://github.com");
  // searchParams encodes the value, so whatever the state contains stays inside it.
  url.searchParams.set("state", state);
  return { ok: true, value: url.toString() };
}


/**
 * The pages' one stylesheet: Greenwright's brand (light and dark), with
 * system fonts only, since the pages load nothing. The Content-Security-
 * Policy allows exactly this text, by its hash; a changed byte is refused.
 */
export const REGISTRATION_STYLE = `:root{--ink:#0C1A14;--paper:#F6F8F5;--surface:#FFFFFF;--border:#DDE4DF;--muted:#5B6B63;--brand:#0B4D33;--pass:#2FD07A;--pass-fg:#137A4B;--fail-fg:#C8322B;--focus:#1F5FCC;color-scheme:light dark}
@media (prefers-color-scheme: dark){:root{--ink:#E8EFEA;--paper:#0C1A14;--surface:#12231B;--border:#24392F;--muted:#9FB2A8;--brand:#2FD07A;--pass-fg:#2FD07A;--fail-fg:#FF7A72;--focus:#5B9BFF}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;background:var(--paper);color:var(--ink);font:400 16px/1.6 Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;display:flex;justify-content:center;padding:48px 16px}
main{width:100%;max-width:640px}
.logo{display:block;width:220px;height:auto;margin:0 0 32px}
.logo .brace{stroke:var(--ink)}.logo .check{stroke:var(--pass)}.logo .green{fill:var(--brand)}.logo .wright{fill:var(--ink)}
.card{background:var(--surface);border:1px solid var(--border);border-radius:16px;padding:32px}
h1{font:600 28px/1.25 "Space Grotesk",system-ui,sans-serif;letter-spacing:-.01em;margin:0 0 12px}
p{margin:0 0 16px}.muted{color:var(--muted)}
h2{font:600 15px/1.4 system-ui,sans-serif;margin:24px 0 8px}
table{width:100%;border-collapse:collapse;font-size:15px}
th,td{text-align:left;vertical-align:top;padding:10px 0;border-top:1px solid var(--border)}
th{width:140px;font-weight:600;padding-right:16px}td .level{display:block;color:var(--muted);font-size:13px}
ul{margin:0;padding-left:20px}li{margin:4px 0}
form{margin:28px 0 0}
button{font:600 16px system-ui,sans-serif;background:var(--pass);color:#0C1A14;border:0;border-radius:8px;padding:12px 22px;cursor:pointer}
button:hover{filter:brightness(1.05)}button:focus-visible{outline:2px solid var(--focus);outline-offset:3px}
.note{margin:20px 0 0;font-size:14px;color:var(--muted)}
.result{display:flex;gap:14px;align-items:flex-start}
.mark{flex:none;width:36px;height:36px;border-radius:50%;display:grid;place-items:center;font-weight:700;color:#0C1A14}
.mark.ok{background:var(--pass)}.mark.no{background:var(--fail-fg);color:#fff}
@media (max-width:520px){.card{padding:22px}th{width:110px}}`;

/** The hash of REGISTRATION_STYLE as the Content-Security-Policy names it: "sha256-<base64>". */
export const REGISTRATION_STYLE_HASH = `sha256-${createHash("sha256").update(REGISTRATION_STYLE).digest("base64")}`;

/**
 * The logo, drawn inline: markup the page carries, not an image it loads.
 * Its colours come from the stylesheet, so they follow light and dark.
 */
const LOGO = `<svg class="logo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 381 64" role="img" aria-label="Greenwright"><path d="M20 12 C12 12 12 18 12 24 C12 29 8 32 6 32 C8 32 12 35 12 40 C12 46 12 52 20 52" class="brace" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M44 12 C52 12 52 18 52 24 C52 29 56 32 58 32 C56 32 52 35 52 40 C52 46 52 52 44 52" class="brace" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M23 33 L29.5 39.5 L41 26" class="check" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" fill="none"/><g class="green" transform="translate(80 49.5) scale(0.05000 -0.05000)"><path transform="translate(0 0)" d="M312 -14Q238 -14 179.5 18.5Q121 51 86.5 113.5Q52 176 52 267V433Q52 569 128.0 641.5Q204 714 332 714Q460 714 529.0 645.5Q598 577 598 461V457H480V465Q480 505 464.0 537.0Q448 569 415.0 587.5Q382 606 332 606Q258 606 215.5 560.5Q173 515 173 435V265Q173 186 215.5 139.0Q258 92 334 92Q410 92 445.0 133.0Q480 174 480 238V250H303V352H598V0H488V69H471Q463 51 446.0 31.5Q429 12 397.5 -1.0Q366 -14 312 -14Z"/><path transform="translate(661 0)" d="M73 0V494H186V437H203Q214 468 240.0 482.0Q266 496 302 496H362V394H300Q250 394 219.0 367.5Q188 341 188 286V0Z"/><path transform="translate(1052 0)" d="M299 -14Q225 -14 168.5 17.5Q112 49 80.5 106.5Q49 164 49 241V253Q49 331 80.0 388.0Q111 445 167.0 476.5Q223 508 296 508Q368 508 422.0 476.5Q476 445 506.0 388.0Q536 331 536 255V214H165Q167 156 206.0 121.0Q245 86 302 86Q358 86 385.0 110.5Q412 135 426 166L521 117Q507 90 480.5 59.5Q454 29 410.0 7.5Q366 -14 299 -14ZM166 301H419Q415 350 381.5 379.0Q348 408 295 408Q240 408 207.0 379.0Q174 350 166 301Z"/><path transform="translate(1633 0)" d="M299 -14Q225 -14 168.5 17.5Q112 49 80.5 106.5Q49 164 49 241V253Q49 331 80.0 388.0Q111 445 167.0 476.5Q223 508 296 508Q368 508 422.0 476.5Q476 445 506.0 388.0Q536 331 536 255V214H165Q167 156 206.0 121.0Q245 86 302 86Q358 86 385.0 110.5Q412 135 426 166L521 117Q507 90 480.5 59.5Q454 29 410.0 7.5Q366 -14 299 -14ZM166 301H419Q415 350 381.5 379.0Q348 408 295 408Q240 408 207.0 379.0Q174 350 166 301Z"/><path transform="translate(2214 0)" d="M73 0V494H186V425H203Q216 453 250.0 478.0Q284 503 353 503Q410 503 454.0 477.0Q498 451 522.5 405.0Q547 359 547 296V0H432V287Q432 347 402.5 376.5Q373 406 319 406Q258 406 223.0 365.5Q188 325 188 250V0Z"/></g><g class="wright" transform="translate(221.45000000000002 49.5) scale(0.05000 -0.05000)"><path transform="translate(0 0)" d="M130 0 46 493H149L211 69H227L313 493H480L565 69H581L643 493H746L662 0H489L404 423H388L303 0Z"/><path transform="translate(792 0)" d="M76 0V493H177V435H193Q205 466 231.5 480.5Q258 495 297 495H356V402H293Q243 402 211.0 374.5Q179 347 179 290V0Z"/><path transform="translate(1179 0)" d="M76 0V493H179V0ZM128 560Q98 560 77.5 579.5Q57 599 57 630Q57 661 77.5 680.5Q98 700 128 700Q159 700 179.0 680.5Q199 661 199 630Q199 599 179.0 579.5Q159 560 128 560Z"/><path transform="translate(1435 0)" d="M52 244V259Q52 337 83.5 392.0Q115 447 167.0 477.0Q219 507 281 507Q353 507 391.5 480.0Q430 453 448 422H464V493H564V-101Q564 -146 537.5 -173.0Q511 -200 465 -200H133V-110H433Q462 -110 462 -80V77H446Q435 59 415.0 40.0Q395 21 362.5 9.0Q330 -3 281 -3Q219 -3 166.5 26.5Q114 56 83.0 111.5Q52 167 52 244ZM309 87Q376 87 419.5 129.5Q463 172 463 247V256Q463 333 420.0 374.5Q377 416 309 416Q243 416 199.5 374.5Q156 333 156 256V247Q156 172 199.5 129.5Q243 87 309 87Z"/><path transform="translate(2075 0)" d="M76 0V700H179V423H195Q205 442 223.5 460.0Q242 478 272.5 489.5Q303 501 350 501Q406 501 449.5 476.0Q493 451 518.0 405.5Q543 360 543 296V0H440V288Q440 352 408.0 382.5Q376 413 320 413Q256 413 217.5 371.0Q179 329 179 249V0Z"/><path transform="translate(2690 0)" d="M261 0Q216 0 189.5 27.0Q163 54 163 99V406H27V493H163V656H266V493H413V406H266V117Q266 87 294 87H397V0Z"/></g></svg>`;

/** What the App may do, and why: one row per permission in the manifest (Section 9.2). */
const PERMISSIONS: readonly (readonly [name: string, level: string, why: string])[] = [
  ["Contents", "Read and write", "To read the code and to push the issue's branch, one tested commit at a time."],
  ["Issues", "Read and write", "To read labelled issues and /wright commands, and to keep one status comment on each issue up to date."],
  ["Pull requests", "Read and write", "To open the pull request for an issue and to post the reviewers' findings on it."],
  ["Checks", "Read and write", "To report the test-first check and each reviewer's verdict on the pull request."],
  ["Metadata", "Read", "GitHub gives every App this: the repository's name and settings, nothing private."],
];

/** A whole page: the logo, then `body` on a card. */
function page(title: string, body: string): string {
  return [
    "<!doctype html>",
    '<html lang="en">',
    `<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>${REGISTRATION_STYLE}</style></head>`,
    "<body><main>",
    LOGO,
    `<div class="card">${body}</div>`,
    "</main></body>",
    "</html>",
  ].join("\n");
}

/**
 * The local page that sends the manifest to GitHub when the user clicks its
 * button: what the App will be allowed to do and why, what it is never
 * given, and one button. It contains no JavaScript at all: a plain form is
 * all the manifest flow needs.
 */
export function registrationPage(manifest: GitHubAppManifest, actionUrl: string): string {
  const rows = PERMISSIONS.map(
    ([name, level, why]) => `<tr><th scope="row">${name}</th><td>${why}<span class="level">${level}</span></td></tr>`,
  ).join("");
  return page(
    "Create your Greenwright GitHub App",
    [
      "<h1>Create your Greenwright GitHub App</h1>",
      `<p>Greenwright works on GitHub as its own App, <strong>${escapeHtml(manifest.name)}</strong>, which belongs to you. You choose the repositories it may see when you install it, next.</p>`,
      "<h2>What it will be allowed to do</h2>",
      `<table>${rows}</table>`,
      "<h2>What it is never given</h2>",
      "<ul><li><strong>Workflows</strong>: so GitHub itself refuses any change Greenwright might make to your CI files.</li>",
      "<li><strong>Administration</strong>: Greenwright never changes a repository's settings, its branch protection or its members.</li></ul>",
      `<form action="${escapeHtml(actionUrl)}" method="post">`,
      `<input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest))}">`,
      '<button type="submit">Continue on GitHub</button>',
      "</form>",
      '<p class="note">GitHub shows you the App\'s name and these permissions before anything is created. This page runs on your own computer, at 127.0.0.1, and sends nothing anywhere but to GitHub when you click.</p>',
    ].join("\n"),
  );
}

/** The page shown once the App exists. */
export function registrationDonePage(): string {
  return page(
    "Your Greenwright GitHub App is ready",
    '<div class="result"><span class="mark ok">✓</span><div><h1>The App is ready</h1><p>Your Greenwright GitHub App has been created. You can close this tab and return to the terminal.</p></div></div>',
  );
}

/** The page shown for a callback Greenwright refused, with the reason, as text. */
export function registrationRefusedPage(reason: string): string {
  return page(
    "Greenwright refused this callback",
    `<div class="result"><span class="mark no">✕</span><div><h1>Greenwright refused this callback</h1><p>${escapeHtml(reason)}</p><p class="muted">Nothing was created from it. If you are setting up Greenwright, go back to the terminal: it is still waiting.</p></div></div>`,
  );
}

/**
 * Makes text safe to place inside an HTML attribute value. Without it, a
 * quote in the text would end the attribute early, and whatever followed
 * would be read as HTML (the classic cross-site scripting bug).
 */
function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}