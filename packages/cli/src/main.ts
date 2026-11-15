// Entry point of the `greenwright` command. Everything testable lives in
// cli.ts; this file only connects it to the real machine.
import { homedir } from "node:os";
import { runCli } from "./cli.js";
import { setTimeout as delay } from "node:timers/promises";

// Ctrl+C: `watch` handles it itself, to finish the current poll and say goodbye.
// Every other command keeps Node's default, which stops the process at once.
// `once`: a second Ctrl+C falls back to the default and stops immediately.
const stop = new AbortController();
if (process.argv[2] === "watch") {
  process.once("SIGINT", () => stop.abort());
}

process.exitCode = await runCli(process.argv.slice(2), {
  home: homedir(),
  env: process.env,
  fetch,
  print: (line) => console.log(line),
  // The address is printed by runInit; the user opens it (most terminals make it clickable).
  browser: () => {},
  // Resolves after `ms`, or early when the signal is aborted (the abort is not an error here).
  sleep: (ms, signal) => delay(ms, undefined, { signal }).catch(() => {}),
  signal: stop.signal,
});