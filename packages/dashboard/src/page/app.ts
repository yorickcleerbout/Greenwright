// The page at work: which run is open, and keeping it all up to date.

/** How often the page asks again, while it can be seen. */
export const REFRESH_MS = 5_000;

/** Shows the page in `window` and keeps it up to date; resolves once the first answer is shown. */
export async function startApp(_window: Window & typeof globalThis): Promise<void> {}
