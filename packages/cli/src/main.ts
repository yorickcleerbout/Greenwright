// Entry point of the `greenwright` command. Everything testable lives in
// cli.ts; this file only connects it to the real machine.
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { styleText } from "node:util";
import { runCli } from "./cli.js";
import { colourChoice } from "./colour.js";
import { paint } from "./paint.js";
import { STOPPING, stopSignals } from "./stop-signals.js";
import { versionLine } from "./version.js";

// Colours only for a person at a terminal that shows them, and not after
// --no-color, which is taken out before the command line is read. The words
// are the same either way; `--log` gets them plain (the tee in cli.ts writes
// the line it was given, before painting).
const choice = colourChoice(process.argv.slice(2), process.stdout);
const style = (format: string | readonly string[], text: string) =>
  // The choice is made above, so styleText need not check the stream again.
  styleText(format as Parameters<typeof styleText>[0], text, { validateStream: false });
const print = choice.colour
  ? (text: string) =>
      console.log(
        text
          .split("\n")
          .map((line) => paint(line, style))
          .join("\n"),
      )
  : (text: string) => console.log(text);

// Ctrl+C, a service manager's stop, a closed terminal: `watch` and `start` handle
// them themselves, to stop their agents and proxies (stopSignals). Every
// other command keeps Node's default, which stops the process at once.
// `once`: a second signal falls back to the default and stops immediately.
const stop = new AbortController();
for (const signal of stopSignals(choice.args[0])) {
  process.once(signal, () => {
    // Only Ctrl+C has a terminal that still shows it.
    if (signal === "SIGINT") print(STOPPING);
    stop.abort();
  });
}

// The package's own package.json, three folders up in the published package
// and in a clone alike (lib/cli/src or packages/cli/src). Missing or
// unreadable, the line says the version is not known.
const manifest = await readFile(new URL("../../../package.json", import.meta.url), "utf8").catch(() => undefined);

process.exitCode = await runCli([...choice.args], {
  version: versionLine(manifest),
  home: homedir(),
  env: process.env,
  fetch,
  print,
  // The address is printed by runInit; the user opens it (most terminals make it clickable).
  browser: () => {},
  // Resolves after `ms`, or early when the signal is aborted (the abort is not an error here).
  sleep: (ms, signal) => delay(ms, undefined, { signal }).catch(() => {}),
  signal: stop.signal,
});
