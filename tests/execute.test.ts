import { describe, expect, it } from "vitest";

import type { ToolUseBlock } from "../src/llm/provider";
import type { Contract } from "../src/tenants/schema";
import type { KnowledgeHit, ToolRuntime } from "../src/tools/execute";
import { executeServerCall, packHits } from "../src/tools/execute";

const hit = (documentId: string, text: string): KnowledgeHit => ({
  documentId,
  title: "Guide",
  text,
});

describe("packing knowledge hits", () => {
  it("packs whole hits in order while they fit and stops before the first that does not", () => {
    const packed = packHits([hit("a", "short one"), hit("b", "x".repeat(200))], 100);
    expect(packed).toBe("[1] Guide (a)\nshort one");
  });

  it("cuts an oversized first hit at a word and marks the cut instead of returning nothing", () => {
    const text = Array.from({ length: 60 }, (_, index) => `word${String(index)}`).join(" ");
    const packed = packHits([hit("big", text), hit("next", "never reached")], 80);
    expect(packed.length).toBeLessThanOrEqual(80);
    expect(packed.startsWith("[1] Guide (big)\nword0 word1")).toBe(true);
    expect(packed.endsWith(" […]")).toBe(true);
    const kept = packed.slice("[1] Guide (big)\n".length, -" […]".length);
    expect(text.startsWith(kept)).toBe(true);
    expect(text.charAt(kept.length)).toBe(" ");
    expect(packed).not.toContain("never reached");
  });

  it("keeps a first hit whole when only its trailing blank line is over the limit", () => {
    const entry = "[1] Guide (a)\nexactly";
    expect(packHits([hit("a", "exactly")], entry.length)).toBe(entry);
  });

  it("returns nothing when there are no hits or no room even for the marker", () => {
    expect(packHits([], 100)).toBe("");
    expect(packHits([hit("a", "text that will not fit")], 2)).toBe("");
  });
});

describe("knowledge tool", () => {
  const contract = {
    tools: [
      {
        name: "search_knowledge",
        description: "Search.",
        input_schema: {},
        run: { kind: "knowledge" },
      },
    ],
  } as unknown as Contract;
  const runtimeWith = (hits: KnowledgeHit[], maxChars: number): ToolRuntime => ({
    allowedHosts: [],
    maxChars,
    fetcher: () => Promise.reject(new Error("no network in unit tests")),
    searchKnowledge: () => Promise.resolve(hits),
  });
  const call: ToolUseBlock = {
    type: "tool_use",
    id: "k1",
    name: "search_knowledge",
    input: { query: "pump" },
  };

  it("hands the model a cut-down passage when the only match is longer than the limit", async () => {
    const result = await executeServerCall(
      runtimeWith([hit("big", "pump ".repeat(100))], 60),
      contract,
      call,
    );
    expect(result.content).toContain("[1] Guide (big)");
    expect(result.content.endsWith(" […]")).toBe(true);
    expect(result.is_error).toBeUndefined();
  });

  it("still says nothing matched when the search finds nothing", async () => {
    const result = await executeServerCall(runtimeWith([], 60), contract, call);
    expect(result.content).toBe("Nothing in the knowledge base matched.");
  });
});
