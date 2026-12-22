import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AGENT_LOOP_BOOT, agentLoopInput } from "../src/agent-loop.js";
import { agentLoop } from "../src/sandbox/agent-loop.mjs";

const TOKEN = "gwr_test-only-run-token";
const MODEL_URL = "http://10.89.0.7:8080";
const REQUEST = { model: "claude-sonnet-5-5", max_tokens: 4096, system: "You write specs.", messages: [{ role: "user", content: "The issue, as data." }] };

/** Anthropic's prompt-cache marker, which the loop puts on what each turn resends. */
const CACHE = { cache_control: { type: "ephemeral" } };

/** A message as the Messages API answers. */
const message = (stop: string, content: unknown[]) => ({ type: "message", role: "assistant", stop_reason: stop, content });
const FINAL = message("end_turn", [{ type: "text", text: '{"title":"Discount codes"}' }]);
const ASKS = message("tool_use", [
  { type: "thinking", thinking: "Let me look.", signature: "sig" },
  { type: "tool_use", id: "toolu_1", name: "read_file", input: { path: "package.json" } },
  { type: "tool_use", id: "toolu_2", name: "read_file", input: { path: "../secret" } },
]);

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "greenwright-loop-"));
  await writeFile(join(root, "package.json"), '{ "name": "shop" }\n');
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** A fake model proxy that answers with `answers` in turn (a status and body each), recording each request. */
function fakeFetch(answers: { status: number; body: unknown }[]) {
  const requests: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  const fetchImpl = async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    const answer = answers.shift() ?? { status: 500, body: { error: "no more answers" } };
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  };
  return { fetchImpl, requests };
}

const run = (fetchImpl: typeof fetch, limits = {}) => agentLoop({ input: { token: TOKEN, request: REQUEST, limits }, modelUrl: MODEL_URL, root, fetchImpl });

describe("agentLoop", () => {
  it("asks the model through the proxy with the run token and the tools, and answers with its final message", async () => {
    const proxy = fakeFetch([{ status: 200, body: FINAL }]);
    expect(await run(proxy.fetchImpl)).toEqual({ status: 200, body: FINAL, turns: 1 });

    const [first] = proxy.requests;
    expect(first?.url).toBe(`${MODEL_URL}/v1/messages`);
    expect(first?.headers.get("x-api-key")).toBe(TOKEN);
    // The instructions, the tools and the conversation are marked for the prompt cache.
    expect(first?.body).toMatchObject({
      model: REQUEST.model,
      max_tokens: 4096,
      system: [{ type: "text", text: REQUEST.system, ...CACHE }],
      messages: [{ role: "user", content: [{ type: "text", text: "The issue, as data.", ...CACHE }] }],
    });
    expect((first?.body.tools as { name: string }[]).map((tool) => tool.name)).toEqual(["list_files", "read_file", "search"]);
    expect((first?.body.tools as object[]).at(-1)).toMatchObject(CACHE);
    expect(first?.body).not.toHaveProperty("tool_choice");
  });

  it("runs the tools the model asks for, and sends their answers back after the model's own turn, unchanged", async () => {
    const proxy = fakeFetch([
      { status: 200, body: ASKS },
      { status: 200, body: FINAL },
    ]);
    expect(await run(proxy.fetchImpl)).toEqual({ status: 200, body: FINAL, turns: 2 });

    const messages = proxy.requests[1]?.body.messages as unknown[];
    expect(messages).toEqual([
      { role: "user", content: [{ type: "text", text: "The issue, as data.", ...CACHE }] },
      { role: "assistant", content: ASKS.content },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "toolu_1", content: '1\t{ "name": "shop" }', is_error: false },
          { type: "tool_result", tool_use_id: "toolu_2", content: "../secret is outside the repository.", is_error: true, ...CACHE },
        ],
      },
    ]);
  });

  it("takes the tools away on the last turn, so the model must answer", async () => {
    const proxy = fakeFetch([
      { status: 200, body: ASKS },
      { status: 200, body: FINAL },
    ]);
    await run(proxy.fetchImpl, { maxTurns: 2 });
    expect(proxy.requests[1]?.body.tool_choice).toEqual({ type: "none" });
  });

  it("gives up when the model still asks for tools after its last turn", async () => {
    const proxy = fakeFetch([
      { status: 200, body: ASKS },
      { status: 200, body: ASKS },
    ]);
    expect(await run(proxy.fetchImpl, { maxTurns: 2 })).toEqual({ error: "turns" });
  });

  it("passes on what the proxy says when it refuses, and stops", async () => {
    const proxy = fakeFetch([{ status: 429, body: { error: { message: "the run's budget is spent" } } }]);
    expect(await run(proxy.fetchImpl)).toEqual({ status: 429, body: { error: { message: "the run's budget is spent" } } });
  });

  it("says when the proxy cannot be reached", async () => {
    const unreachable = async () => {
      throw new TypeError("fetch failed");
    };
    expect(await run(unreachable)).toEqual({ error: "unreachable" });
  });

  it("bounds the turns, however many are asked for", async () => {
    const asks = Array.from({ length: 60 }, () => ({ status: 200, body: ASKS }));
    const proxy = fakeFetch(asks);
    expect(await run(proxy.fetchImpl, { maxTurns: 1000 })).toEqual({ error: "turns" });
    expect(proxy.requests).toHaveLength(50);
  });
});

describe("the steps agentLoop reports while it works (ADR-0024)", () => {
  const call = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input });

  it("are each tool it ran, with what it was about and whether it was refused, and what the model said on the way, never its reasoning", async () => {
    const proxy = fakeFetch([
      {
        status: 200,
        body: message("tool_use", [
          { type: "thinking", thinking: "secret reasoning", signature: "sig" },
          { type: "text", text: "Let me look at the package first." },
          call("1", "list_files", {}),
          call("2", "read_file", { path: "package.json", start_line: 1 }),
          call("3", "search", { text: "shop", path: "src" }),
          call("4", "read_file", { path: "../secret" }),
        ]),
      },
      {
        status: 200,
        body: message("tool_use", [
          call("5", "write_file", { path: "src/new.js", content: "export const secretContent = 1;" }),
          call("6", "edit_file", { path: "package.json", old_text: "shop", new_text: "store" }),
          call("7", "delete_file", { path: "src/new.js" }),
          call("8", "no_such_tool", { path: "x" }),
        ]),
      },
      { status: 200, body: message("end_turn", [{ type: "text", text: '{"message":"feat: x"}' }]) },
    ]);
    const steps: unknown[] = [];
    await agentLoop({
      input: { token: TOKEN, request: REQUEST, tools: "build" },
      modelUrl: MODEL_URL,
      root,
      fetchImpl: proxy.fetchImpl,
      report: (step: unknown) => steps.push(step),
    });
    expect(steps).toEqual([
      { tool: "say", text: "Let me look at the package first." },
      { tool: "list_files", text: "" },
      { tool: "read_file", text: "package.json" },
      { tool: "search", text: '"shop" in src', refused: true },
      { tool: "read_file", text: "../secret", refused: true },
      { tool: "write_file", text: "src/new.js" },
      { tool: "edit_file", text: "package.json" },
      { tool: "delete_file", text: "src/new.js" },
      { tool: "no_such_tool", text: "x", refused: true },
    ]);
    expect(JSON.stringify(steps)).not.toMatch(/reasoning|secretContent/);
  });

  it("are cut to a line's length, and a report that fails never stops the work", async () => {
    const proxy = fakeFetch([
      { status: 200, body: message("tool_use", [{ type: "text", text: "x".repeat(5_000) }, call("1", "read_file", { path: "p".repeat(5_000) })]) },
      { status: 200, body: FINAL },
    ]);
    const lengths: number[] = [];
    const done = await agentLoop({
      input: { token: TOKEN, request: REQUEST },
      modelUrl: MODEL_URL,
      root,
      fetchImpl: proxy.fetchImpl,
      report: (step: { text: string }) => {
        lengths.push(step.text.length);
        throw new Error("the pipe is closed");
      },
    });
    expect(lengths).toEqual([500, 500]);
    expect(done).toEqual({ status: 200, body: FINAL, turns: 2 });
  });
});

describe("agentLoop when the model answers with more than the JSON object", () => {
  const PROSE = message("end_turn", [{ type: "text", text: 'I wrote the test. Here is my answer: {"title":"Discount codes"}' }]);
  const FENCED = message("end_turn", [{ type: "text", text: '```json\n{"title":"Discount codes"}\n```' }]);

  it("asks once more, without tools, for the JSON object alone, and answers with that; one alone or in a json block is taken as it is", async () => {
    const fenced = fakeFetch([{ status: 200, body: FENCED }]);
    expect(await run(fenced.fetchImpl)).toEqual({ status: 200, body: FENCED, turns: 1 });

    const proxy = fakeFetch([
      { status: 200, body: PROSE },
      { status: 200, body: FINAL },
    ]);
    expect(await run(proxy.fetchImpl)).toEqual({ status: 200, body: FINAL, turns: 2 });

    const second = proxy.requests[1]?.body;
    expect(second?.tool_choice).toEqual({ type: "none" });
    expect((second?.messages as unknown[]).slice(-2)).toEqual([
      { role: "assistant", content: PROSE.content },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: "Your answer must be the JSON object the instructions ask for and nothing else: no text before or after it. Answer again with only that object.",
            ...CACHE,
          },
        ],
      },
    ]);
  });

  it("asks only once, also on the last turn, and then passes on whatever the model answered", async () => {
    const proxy = fakeFetch([
      { status: 200, body: PROSE },
      { status: 200, body: PROSE },
    ]);
    expect(await run(proxy.fetchImpl, { maxTurns: 1 })).toEqual({ status: 200, body: PROSE, turns: 2 });
    expect(proxy.requests).toHaveLength(2);
  });
});

describe("agentLoop for the builder", () => {
  const WRITES = message("tool_use", [
    { type: "tool_use", id: "toolu_1", name: "write_file", input: { path: "src/discount.js", content: "export const SAVE10 = 0.1;\n" } },
    { type: "tool_use", id: "toolu_2", name: "read_file", input: { path: "src/discount.js" } },
  ]);

  it("offers the writing tools too, and answers with the files the builder changed, leaving the disk alone", async () => {
    const proxy = fakeFetch([
      { status: 200, body: WRITES },
      { status: 200, body: FINAL },
    ]);
    const output = await agentLoop({ input: { token: TOKEN, request: REQUEST, tools: "build" }, modelUrl: MODEL_URL, root, fetchImpl: proxy.fetchImpl });

    expect(output).toEqual({
      status: 200,
      body: FINAL,
      turns: 2,
      changes: [{ path: "src/discount.js", mode: "100644", content: "export const SAVE10 = 0.1;\n" }],
    });
    expect((proxy.requests[0]?.body.tools as { name: string }[]).map((tool) => tool.name)).toEqual([
      "list_files",
      "read_file",
      "search",
      "write_file",
      "edit_file",
      "delete_file",
    ]);
    expect((proxy.requests[1]?.body.messages as { content: unknown }[]).at(-1)?.content).toEqual([
      { type: "tool_result", tool_use_id: "toolu_1", content: "Wrote src/discount.js.", is_error: false },
      { type: "tool_result", tool_use_id: "toolu_2", content: "1\texport const SAVE10 = 0.1;", is_error: false, ...CACHE },
    ]);
    await expect(readFile(join(root, "src", "discount.js"), "utf8")).rejects.toThrow();
  });
});

describe("the agent loop as a program in the sandbox", () => {
  let server: Server | undefined;
  afterEach(() => {
    server?.close();
    server = undefined;
  });

  it("starts from a short command line, reads its code, the token and the request from stdin, reads /workspace, and prints one line of JSON", async () => {
    const answers = [ASKS, FINAL];
    const received: string[] = [];
    server = createServer((request, response) => {
      let text = "";
      request.on("data", (chunk) => (text += chunk));
      request.on("end", () => {
        received.push(text);
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answers.shift()));
      });
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await mkdir(join(root, "src"));

    // Windows refuses a command line of more than 32,767 characters, and the
    // loop's code alone is about that long: only a short boot is an argument.
    expect(AGENT_LOOP_BOOT.length).toBeGreaterThan(0);
    expect(AGENT_LOOP_BOOT.length).toBeLessThan(1000);
    const child = spawn(process.execPath, ["--input-type=module", "-e", AGENT_LOOP_BOOT], {
      env: { ...process.env, GREENWRIGHT_MODEL_URL: url, GREENWRIGHT_WORKSPACE: root },
    });
    let stdout = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.stdin.end(agentLoopInput({ token: TOKEN, request: REQUEST }));
    const code = await new Promise<number | null>((resolve) => child.on("close", resolve));

    expect(code).toBe(0);
    expect(stdout).toMatch(/^\{.*\}$/);
    expect(JSON.parse(stdout)).toEqual({ status: 200, body: FINAL, turns: 2 });
    // Its steps, one line of JSON each, apart from the answer.
    expect(stderr).toBe('{"tool":"read_file","text":"package.json"}\n{"tool":"read_file","text":"../secret","refused":true}\n');
    expect(received[1]).toContain('1\\t{ \\"name\\": \\"shop\\" }');
  });
});
