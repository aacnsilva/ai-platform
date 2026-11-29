import { bm25, tokenize } from "../knowledge/rank";
import type { Hit } from "../knowledge/search";

export interface CorpusDocument {
  id: string;
  title: string;
  plans: string[] | null;
  tags: string[] | null;
  texts: readonly string[];
}

export interface SearchRequest {
  query: string;
  plan: string | null;
  tags?: readonly string[] | undefined;
}

export interface ReportedHit {
  rank: number;
  docId: string;
  title: string;
  heading: string | null;
  text: string;
  score: number;
  tags: string[] | null;
  plans: string[] | null;
}

interface CorpusChunk {
  document: CorpusDocument;
  text: string;
}

const HEADING = /^#{1,6}\s+(.+)$/m;
const SCORE_PRECISION = 1000;

const matchesTags = (document: CorpusDocument, tags: readonly string[] | undefined): boolean =>
  tags === undefined ||
  tags.length === 0 ||
  document.tags === null ||
  document.tags.length === 0 ||
  document.tags.some((tag) => tags.includes(tag));

export const isVisibleTo = (document: CorpusDocument, request: SearchRequest): boolean =>
  (document.plans === null || (request.plan !== null && document.plans.includes(request.plan))) &&
  matchesTags(document, request.tags);

export const headingOf = (text: string): string | null => HEADING.exec(text)?.[1]?.trim() ?? null;

const visibleChunks = (corpus: readonly CorpusDocument[], request: SearchRequest): CorpusChunk[] =>
  corpus
    .filter((document) => isVisibleTo(document, request))
    .flatMap((document) => document.texts.map((text) => ({ document, text })));

const rounded = (value: number): number => Math.round(value * SCORE_PRECISION) / SCORE_PRECISION;

export const reportHits = (
  hits: readonly Hit[],
  corpus: readonly CorpusDocument[],
  request: SearchRequest,
): ReportedHit[] => {
  const chunks = visibleChunks(corpus, request);
  const scores = bm25(
    tokenize(request.query),
    chunks.map((chunk) => tokenize(`${chunk.document.title} ${chunk.text}`)),
  );
  return hits.map((hit, index) => {
    const position = chunks.findIndex(
      (chunk) => chunk.document.id === hit.documentId && chunk.text === hit.text,
    );
    const document = chunks[position]?.document;
    return {
      rank: index + 1,
      docId: hit.documentId,
      title: hit.title,
      heading: headingOf(hit.text),
      text: hit.text,
      score: rounded(scores[position] ?? 0),
      tags: document?.tags ?? null,
      plans: document?.plans ?? null,
    };
  });
};
