import type { ToolResultBlock, ToolUseBlock } from "../llm/provider";
import type { Contract, ToolDefinition } from "../tenants/schema";
import type { ToolOutput } from "./http-tool";
import { runHttpTool } from "./http-tool";

export interface KnowledgeHit {
  documentId: string;
  title: string;
  text: string;
}

export interface ToolRuntime {
  allowedHosts: readonly string[];
  maxChars: number;
  fetcher: typeof fetch;
  signal?: AbortSignal;
  searchKnowledge: (query: string, tags?: readonly string[]) => Promise<KnowledgeHit[]>;
}

const MAX_QUERY_CHARS = 400;
const TAG_PATTERN = /^[a-z0-9][a-z0-9._-]{0,40}$/;

const tagsOf = (input: Record<string, unknown>): string[] | undefined => {
  const raw =
    typeof input["tag"] === "string"
      ? [input["tag"]]
      : Array.isArray(input["tags"])
        ? input["tags"].filter((entry): entry is string => typeof entry === "string")
        : [];
  const valid = [
    ...new Set(raw.map((entry) => entry.trim()).filter((entry) => TAG_PATTERN.test(entry))),
  ];
  return valid.length > 0 ? valid : undefined;
};

export const definitionOf = (contract: Contract, call: ToolUseBlock): ToolDefinition | undefined =>
  contract.tools.find((tool) => tool.name === call.name);

export const runsOnClient = (contract: Contract, call: ToolUseBlock): boolean =>
  definitionOf(contract, call)?.run.kind === "client";

const TRUNCATION_MARKER = " […]";

const entryOf = (hit: KnowledgeHit, index: number): string =>
  `[${String(index + 1)}] ${hit.title} (${hit.documentId})\n${hit.text}\n\n`;

const truncated = (entry: string, maxChars: number): string => {
  const whole = entry.trimEnd();
  if (whole.length <= maxChars) {
    return whole;
  }
  const room = maxChars - TRUNCATION_MARKER.length;
  if (room <= 0) {
    return "";
  }
  const window = entry.slice(0, room);
  const wordEnd = window.search(/\s\S*$/);
  const cut = wordEnd > room / 2 ? window.slice(0, wordEnd) : window;
  return `${cut.trimEnd()}${TRUNCATION_MARKER}`;
};

export const packHits = (hits: readonly KnowledgeHit[], maxChars: number): string => {
  let packed = "";
  for (const [index, hit] of hits.entries()) {
    const entry = entryOf(hit, index);
    if (packed.length + entry.length > maxChars) {
      return packed === "" ? truncated(entry, maxChars) : packed.trim();
    }
    packed += entry;
  }
  return packed.trim();
};

const searchKnowledge = async (runtime: ToolRuntime, call: ToolUseBlock): Promise<ToolOutput> => {
  const { query } = call.input;
  if (typeof query !== "string" || query.trim() === "") {
    return { content: "Give a query to search for.", isError: true };
  }
  const hits = await runtime.searchKnowledge(
    query.trim().slice(0, MAX_QUERY_CHARS),
    tagsOf(call.input),
  );
  const packed = packHits(hits, runtime.maxChars);
  return {
    content: packed === "" ? "Nothing in the knowledge base matched." : packed,
    isError: false,
  };
};

const run = async (
  runtime: ToolRuntime,
  definition: ToolDefinition | undefined,
  call: ToolUseBlock,
): Promise<ToolOutput> => {
  if (definition === undefined || definition.run.kind === "client") {
    return { content: "This tool cannot run here.", isError: true };
  }
  if (definition.run.kind === "knowledge") {
    return searchKnowledge(runtime, call);
  }
  return runHttpTool(definition.run.url, call.input, runtime);
};

export const executeServerCall = async (
  runtime: ToolRuntime,
  contract: Contract,
  call: ToolUseBlock,
): Promise<ToolResultBlock> => {
  const output = await run(runtime, definitionOf(contract, call), call);
  return {
    type: "tool_result",
    tool_use_id: call.id,
    content: output.content,
    ...(output.isError ? { is_error: true } : {}),
  };
};
