import { describe, expect, it } from "vitest";
import { runProcess, stoppable } from "../src/index.js";

/** Runs a small Node.js program: the one program every test machine has. */
const node = (code: string, options = { timeoutMs: 10_000 }) => runProcess(process.execPath, ["-e", code], options);

describe("runProcess", () => {
  it("collects what the program prints, and its exit code", async () => {
    expect(await node('process.stdout.write("out"); process.stderr.write("err"); process.exit(3)')).toEqual({
      ok: true,
      value: { exitCode: 3, stdout: "out", stderr: "err", timedOut: false, truncated: false },
    });
  });

  it("passes arguments as they are, with no shell to read them", async () => {
    const tricky = "$(echo hacked); rm -rf / && `id` | 'quoted' \"double\"";
    const result = await runProcess(process.execPath, ["-e", "process.stdout.write(process.argv[1])", tricky], { timeoutMs: 10_000 });
    expect(result).toMatchObject({ ok: true, value: { stdout: tricky } });
  });

  it("hands the program its input on stdin, and nothing else", async () => {
    const read =
      'let text = ""; process.stdin.on("data", (chunk) => (text += chunk)); process.stdin.on("end", () => process.stdout.write(`${text.length}:${text}`));';
    const input = '{"token":"gwr_test","request":"' + "x".repeat(200_000) + '"}';
    const result = await runProcess(process.execPath, ["-e", read], { timeoutMs: 10_000, input, maxOutputBytes: 1024 * 1024 });
    expect(result).toMatchObject({ ok: true, value: { exitCode: 0, stdout: `${input.length}:${input}` } });
  });

  it("gives the program extra environment variables, next to the ones it already has", async () => {
    const show = 'process.stdout.write(`${process.env.GREENWRIGHT_TEST_VALUE}|${process.env.PATH === undefined ? "no" : "yes"}`)';
    const result = await runProcess(process.execPath, ["-e", show], { timeoutMs: 10_000, env: { GREENWRIGHT_TEST_VALUE: "set for this program" } });
    expect(result).toMatchObject({ ok: true, value: { stdout: "set for this program|yes" } });
    expect(process.env.GREENWRIGHT_TEST_VALUE).toBeUndefined();
  });

  it("closes stdin when there is no input, so nothing can be typed in", async () => {
    const read = 'let text = ""; process.stdin.on("data", (chunk) => (text += chunk)); process.stdin.on("end", () => process.stdout.write(`[${text}]`));';
    expect(await node(read)).toMatchObject({ ok: true, value: { stdout: "[]" } });
  });

  it("kills a program that runs past its time limit", async () => {
    const started = Date.now();
    expect(await node("setInterval(() => {}, 1000)", { timeoutMs: 300 })).toMatchObject({
      ok: true,
      value: { exitCode: null, timedOut: true },
    });
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("keeps no more output than the limit", async () => {
    const result = await runProcess(process.execPath, ["-e", 'process.stdout.write("x".repeat(100000))'], {
      timeoutMs: 10_000,
      maxOutputBytes: 1000,
    });
    expect(result).toMatchObject({ ok: true, value: { truncated: true } });
    expect(result.ok && result.value.stdout.length).toBe(1000);
  });

  it("tells each line while the program still runs, whole characters and all, and what comes after the last line break", async () => {
    const code = [
      'process.stdout.write("one\\ntw");',
      // An é cut in two by the pipe, a Windows line break, and an empty line.
      "setTimeout(() => process.stdout.write(Buffer.from([0x6f, 0x20, 0xc3])), 50);",
      "setTimeout(() => process.stdout.write(Buffer.from([0xa9, 0x0d, 0x0a, 0x0a])), 100);",
      'setTimeout(() => { process.stderr.write("oops"); process.stdout.write("last"); }, 700);',
    ].join("");
    const lines: string[] = [];
    let firstToldAtMs = Number.POSITIVE_INFINITY;
    const onLine = (line: string, stream: string) => {
      lines.push(`${stream}: ${line}`);
      firstToldAtMs = Math.min(firstToldAtMs, Date.now());
    };
    const result = await runProcess(process.execPath, ["-e", code], { timeoutMs: 10_000, onLine });
    const endedAtMs = Date.now();
    expect(lines.filter((line) => line.startsWith("stdout"))).toEqual(["stdout: one", "stdout: two é", "stdout: ", "stdout: last"]);
    expect(lines).toContain("stderr: oops");
    // The program goes on for 700 ms after its first line.
    expect(endedAtMs - firstToldAtMs).toBeGreaterThan(300);
    expect(result).toMatchObject({ ok: true, value: { stdout: "one\ntwo é\r\n\nlast", stderr: "oops" } });
  });

  it("tells a line without end in pieces, keeps telling past the output limit, and goes on when the listener fails", async () => {
    const lines: string[] = [];
    const result = await runProcess(process.execPath, ["-e", 'process.stdout.write("x".repeat(9000) + "\\nend\\n")'], {
      timeoutMs: 10_000,
      maxOutputBytes: 100,
      onLine: (line) => {
        lines.push(line);
        throw new Error("the listener failed");
      },
    });
    expect(lines.map((line) => line.length)).toEqual([4000, 4000, 1000, 3]);
    expect(result).toMatchObject({ ok: true, value: { exitCode: 0, truncated: true } });
  });

  it("kills a program whose work is no longer wanted, and starts none after that, but for one that clears up", async () => {
    const stop = new AbortController();
    const run = stoppable(runProcess, stop.signal);
    const started = Date.now();
    const working = run(process.execPath, ["-e", 'console.log("up"); setTimeout(() => {}, 4000)'], { timeoutMs: 10_000, onLine: () => stop.abort() });
    expect(await working).toEqual({ ok: false, error: "stopped" });
    expect(Date.now() - started).toBeLessThan(3_900);
    const print = ["-e", 'process.stdout.write("ran")'];
    expect(await run(process.execPath, print, { timeoutMs: 10_000 })).toEqual({ ok: false, error: "stopped" });
    expect(await run(process.execPath, print, { timeoutMs: 10_000, cleanup: true })).toMatchObject({ ok: true, value: { stdout: "ran" } });
  });

  it("reports a program that does not exist, without throwing", async () => {
    await expect(runProcess("greenwright-no-such-program", [], { timeoutMs: 1000 })).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining("could not start greenwright-no-such-program"),
    });
  });
});
