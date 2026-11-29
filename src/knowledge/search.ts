import type { TermStats } from "./rank";
import { bm25Stats, cosine, fuse, rankedIndexes, termStats, tokenize } from "./rank";

export interface StoredChunk {
  documentId: string;
  title: string;
  text: string;
  plans: string[] | null;
  tags?: readonly string[] | null;
  model: string | null;
  vector: Float32Array | null;
  terms?: TermStats;
}

export interface SearchInput {
  query: string;
  plan: string | null;
  tags?: readonly string[];
  topK: number;
  embeddingModel: string | null;
  queryVector: number[] | null;
}

export interface Hit {
  documentId: string;
  title: string;
  text: string;
}

const MIN_SIMILARITY = 0.2;

const matchesTags = (chunk: StoredChunk, tags: readonly string[] | undefined): boolean =>
  tags === undefined ||
  tags.length === 0 ||
  chunk.tags === undefined ||
  chunk.tags === null ||
  chunk.tags.length === 0 ||
  chunk.tags.some((tag) => tags.includes(tag));

const isVisible = (chunk: StoredChunk, input: SearchInput): boolean =>
  (chunk.plans === null || (input.plan !== null && chunk.plans.includes(input.plan))) &&
  matchesTags(chunk, input.tags);

const vectorScores = (chunks: readonly StoredChunk[], input: SearchInput): number[] =>
  chunks.map((chunk) => {
    const comparable =
      input.queryVector !== null && chunk.vector !== null && chunk.model === input.embeddingModel;
    const similarity = comparable ? cosine(input.queryVector ?? [], chunk.vector ?? []) : 0;
    return similarity >= MIN_SIMILARITY ? similarity : 0;
  });

export const chunkTerms = (title: string, text: string): TermStats =>
  termStats(tokenize(`${title} ${text}`));

const termsOf = (chunk: StoredChunk): TermStats =>
  chunk.terms ?? chunkTerms(chunk.title, chunk.text);

export const searchChunks = (chunks: readonly StoredChunk[], input: SearchInput): Hit[] => {
  const visible = chunks.filter((chunk) => isVisible(chunk, input));
  const keyword = bm25Stats(tokenize(input.query), visible.map(termsOf));
  const order = fuse([rankedIndexes(keyword), rankedIndexes(vectorScores(visible, input))]);
  return order.slice(0, input.topK).flatMap((index) => {
    const chunk = visible[index];
    return chunk === undefined
      ? []
      : [{ documentId: chunk.documentId, title: chunk.title, text: chunk.text }];
  });
};
