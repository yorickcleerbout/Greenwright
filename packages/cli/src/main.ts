// Entry point of the `greenwright` command. Everything testable lives in
// cli.ts; this file only connects it to the real machine.
import { homedir } from "node:os";
import { runCli } from "./cli.js";

process.exitCode = await runCli(process.argv.slice(2), {
  home: homedir(),
  env: process.env,
  fetch,
  print: (line) => console.log(line),
  // The address is printed by runInit; the user opens it (most terminals make it clickable).
  browser: () => {},
});