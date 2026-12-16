import { describe, expect, it } from "vitest";
import { withCacheBreakpoints } from "../src/sandbox/agent-loop.mjs";

const CACHE = { cache_control: { type: "ephemeral" } };
const TOOLS = [{ name: "list_files" }, { name: "read_file" }, { name: "search" }];
const TURN_1 = { role: "user", content: "The spec, as data." };
const ASKS = { role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name: "read_file", input: { path: "a.js" } }] };
const RESULTS = {
  role: "user",
  content: [
    { type: "tool_result", tool_use_id: "toolu_1", content: "1\tconst a = 1;", is_error: false },
    { type: "tool_result", tool_use_id: "toolu_2", content: "Not found.", is_error: true },
  ],
};

describe("withCacheBreakpoints", () => {
  it("marks the tools and the instructions, which every turn of a run sends unchanged", () => {
    const sent = withCacheBreakpoints({ system: "You write specs.", tools: TOOLS, messages: [TURN_1] });
    expect(sent.tools).toEqual([{ name: "list_files" }, { name: "read_file" }, { name: "search", ...CACHE }]);
    expect(sent.system).toEqual([{ type: "text", text: "You write specs.", ...CACHE }]);
  });

  it("marks the end of the last two user turns, so each turn reads the conversation so far from the cache, on a copy", () => {
    const messages = [TURN_1, ASKS, RESULTS];
    const before = JSON.stringify({ TOOLS, messages });
    const sent = withCacheBreakpoints({ system: "S", tools: TOOLS, messages });
    // Nothing it was given changes: the loop keeps its own conversation unmarked.
    expect(JSON.stringify({ TOOLS, messages })).toBe(before);
    expect(sent.messages).toEqual([
      { role: "user", content: [{ type: "text", text: "The spec, as data.", ...CACHE }] },
      ASKS,
      { role: "user", content: [RESULTS.content[0], { ...RESULTS.content[1], ...CACHE }] },
    ]);
  });

  it("uses at most four breakpoints, the most the API allows, however long the run is", () => {
    const long = [TURN_1, ASKS, RESULTS, ASKS, RESULTS, ASKS, RESULTS];
    const sent = withCacheBreakpoints({ system: "S", tools: TOOLS, messages: long });
    expect(JSON.stringify(sent).split('"cache_control"').length - 1).toBe(4);
    expect(sent.messages.slice(0, 4)).toEqual(long.slice(0, 4));
  });

  it("leaves out the instructions when there are none, and marks the last block of instructions given as blocks", () => {
    expect(withCacheBreakpoints({ tools: TOOLS, messages: [TURN_1] })).not.toHaveProperty("system");
    const blocks = [
      { type: "text", text: "One." },
      { type: "text", text: "Two." },
    ];
    expect(withCacheBreakpoints({ system: blocks, tools: TOOLS, messages: [TURN_1] }).system).toEqual([blocks[0], { ...blocks[1], ...CACHE }]);
  });
});
