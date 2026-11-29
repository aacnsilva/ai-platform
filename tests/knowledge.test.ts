import { describe, expect, it } from "vitest";

import { chunkText } from "../src/knowledge/chunk";
import {
  bm25,
  bm25Stats,
  cosine,
  fuse,
  inverseDocumentFrequency,
  rankedIndexes,
  termStats,
  tokenize,
} from "../src/knowledge/rank";
import type { StoredChunk } from "../src/knowledge/search";
import { chunkTerms, searchChunks } from "../src/knowledge/search";

const chunk = (overrides: Partial<StoredChunk>): StoredChunk => ({
  documentId: "doc",
  title: "Title",
  text: "",
  plans: null,
  model: null,
  vector: null,
  ...overrides,
});

const query = { plan: null, topK: 3, embeddingModel: null, queryVector: null };

describe("chunking", () => {
  it("keeps paragraphs whole and starts a new chunk when the next one would not fit", () => {
    const chunks = chunkText("First paragraph here.\n\nSecond paragraph here.\n\nThird one.", 45);
    expect(chunks).toEqual(["First paragraph here.\n\nSecond paragraph here.", "Third one."]);
  });

  it("starts a chunk at each heading and carries the heading into later chunks of its section", () => {
    const text = `# Tyres\n\n${"Pump each tyre in turn. ".repeat(4)}\n\n${"Check with a gauge. ".repeat(4)}\n\n# Brakes\n\nReplace them below one millimetre.`;
    const chunks = chunkText(text, 130);
    expect(chunks).toHaveLength(3);
    expect(chunks[0]?.startsWith("# Tyres\n\nPump each")).toBe(true);
    expect(chunks[1]?.startsWith("# Tyres\nCheck with a gauge.")).toBe(true);
    expect(chunks[2]).toBe("# Brakes\n\nReplace them below one millimetre.");
  });

  it("splits a paragraph longer than a chunk at a sentence or word, never mid-word", () => {
    const chunks = chunkText(
      "One two three four five six. Seven eight nine ten eleven twelve.",
      30,
    );
    expect(chunks.every((piece) => piece.length <= 30)).toBe(true);
    expect(chunks.join(" ")).toBe(
      "One two three four five six. Seven eight nine ten eleven twelve.",
    );
  });

  it("carries the whole heading trail into the chunks of a nested section", () => {
    const text = [
      "# Bike",
      "Intro to the bike.",
      "## Brakes",
      "Brake intro.",
      "### Pads",
      "Replace pads below one millimetre.",
      "## Tyres",
      "Pump them weekly.",
      "# Rider",
      "Wear a helmet.",
    ].join("\n\n");
    expect(chunkText(text, 1000)).toEqual([
      "# Bike\n\nIntro to the bike.",
      "# Bike\n## Brakes\n\nBrake intro.",
      "# Bike > ## Brakes\n### Pads\n\nReplace pads below one millimetre.",
      "# Bike\n## Tyres\n\nPump them weekly.",
      "# Rider\n\nWear a helmet.",
    ]);
  });

  it("prefixes a continued nested section with its full trail", () => {
    const body = "Pads wear down. ".repeat(6).trim();
    const chunks = chunkText(`# Bike\n\n## Brakes\n\n${body}\n\n${body}`, 120);
    expect(chunks.at(-1)?.startsWith(`# Bike > ## Brakes\n${body}`)).toBe(true);
  });

  it("returns nothing for blank text", () => {
    expect(chunkText(" \n\n \n", 100)).toEqual([]);
  });
});

describe("ranking", () => {
  it("tokenizes without case or accents", () => {
    expect(tokenize("Não há AÇÚCAR, e-mail 42!")).toEqual([
      "nao",
      "ha",
      "acucar",
      "e",
      "mail",
      "42",
    ]);
  });

  it("scores a rare matching term above a common one and ignores unrelated text", () => {
    const documents = [
      tokenize("the pump raises the pressure"),
      tokenize("the the the spokes"),
      tokenize("saddles and pedals"),
    ];
    const scores = bm25(tokenize("the pump"), documents);
    expect(rankedIndexes(scores)).toEqual([0, 1]);
    expect(scores[2]).toBe(0);
  });

  it("gives no weight to a term in nearly every passage of a large enough corpus", () => {
    expect(inverseDocumentFrequency(5, 5)).toBe(0);
    expect(inverseDocumentFrequency(9, 10)).toBe(0);
    expect(inverseDocumentFrequency(4, 5)).toBeGreaterThan(0);
    expect(inverseDocumentFrequency(3, 3)).toBeGreaterThan(0);
    expect(inverseDocumentFrequency(0, 10)).toBeGreaterThan(inverseDocumentFrequency(2, 10));
  });

  it("does not rank passages that share only a common word with the query", () => {
    const documents = [
      "the pump raises the pressure",
      "the saddle height",
      "the chain needs oil",
      "the brake pads wear",
      "the tyre valve",
    ].map(tokenize);
    const scores = bm25(tokenize("the pump"), documents);
    expect(rankedIndexes(scores)).toEqual([0]);
  });

  it("scores the same from precomputed term counts as from tokens", () => {
    const documents = ["pump the tyre", "the pump pump", "saddle"].map(tokenize);
    expect(bm25Stats(tokenize("pump tyre"), documents.map(termStats))).toEqual(
      bm25(tokenize("pump tyre"), documents),
    );
    expect(termStats(tokenize("Pump the pump"))).toEqual({
      counts: new Map([
        ["pump", 2],
        ["the", 1],
      ]),
      length: 3,
    });
  });

  it("measures direction, not length, and refuses vectors of different sizes", () => {
    expect(cosine([1, 0], [5, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBe(0);
    expect(cosine([1, 0], [1, 0, 0])).toBe(0);
    expect(cosine([0, 0], [1, 1])).toBe(0);
  });

  it("fuses rankings so an item both lists like comes first", () => {
    expect(
      fuse([
        [0, 1, 2],
        [1, 3],
      ]),
    ).toEqual([1, 0, 3, 2]);
  });
});

describe("search", () => {
  const chunks = [
    chunk({ documentId: "open", text: "the pump raises the pressure" }),
    chunk({ documentId: "paid", text: "wheel truing spoke key", plans: ["pro"] }),
    chunk({ documentId: "other", text: "saddle heights" }),
  ];

  it("returns the passages that match, best first, up to the requested number", () => {
    const hits = searchChunks(chunks, { ...query, query: "pump pressure", topK: 1 });
    expect(hits.map((hit) => hit.documentId)).toEqual(["open"]);
  });

  it("hides a passage restricted to a plan from every other plan and from no plan", () => {
    const asking = { ...query, query: "wheel truing" };
    expect(searchChunks(chunks, asking)).toEqual([]);
    expect(searchChunks(chunks, { ...asking, plan: "basic" })).toEqual([]);
    expect(searchChunks(chunks, { ...asking, plan: "pro" })[0]?.documentId).toBe("paid");
  });

  it("uses a vector only when it came from the same embedding model as the query", () => {
    const stored = [
      chunk({ documentId: "same", text: "zzz", model: "m1", vector: new Float32Array([1, 0]) }),
      chunk({ documentId: "stale", text: "yyy", model: "m0", vector: new Float32Array([1, 0]) }),
    ];
    const hits = searchChunks(stored, {
      ...query,
      query: "nothing",
      embeddingModel: "m1",
      queryVector: [1, 0],
    });
    expect(hits.map((hit) => hit.documentId)).toEqual(["same"]);
  });

  it("ranks from the cached term counts of a passage rather than its text", () => {
    const cached = [
      chunk({ documentId: "a", text: "unrelated", terms: chunkTerms("Title", "pump pressure") }),
      chunk({ documentId: "b", text: "pump pressure", terms: chunkTerms("Title", "saddle") }),
    ];
    const hits = searchChunks(cached, { ...query, query: "pump" });
    expect(hits.map((hit) => hit.documentId)).toEqual(["a"]);
  });

  it("returns nothing when nothing matches", () => {
    expect(searchChunks(chunks, { ...query, query: "submarine" })).toEqual([]);
  });

  it("filters tagged passages when tags are given while keeping untagged passages visible", () => {
    const tagged = [
      chunk({ documentId: "global", text: "shared topic rules", tags: null }),
      chunk({ documentId: "math", text: "shared topic functions", tags: ["math"] }),
      chunk({ documentId: "grammar", text: "shared topic functions", tags: ["grammar"] }),
    ];
    expect(
      searchChunks(tagged, { ...query, query: "shared topic", tags: ["math"] }).map(
        (hit) => hit.documentId,
      ),
    ).toEqual(["global", "math"]);
    expect(
      searchChunks(tagged, { ...query, query: "shared topic", tags: ["grammar"] }).map(
        (hit) => hit.documentId,
      ),
    ).toEqual(["global", "grammar"]);
    expect(
      searchChunks(tagged, { ...query, query: "shared topic" }).map((hit) => hit.documentId),
    ).toHaveLength(3);
  });
});
