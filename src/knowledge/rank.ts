const K1 = 1.2;
const B = 0.75;
const RRF_K = 60;
const DIACRITICS = /\p{Diacritic}/gu;
const WORD = /[\p{L}\p{N}]+/gu;

export const tokenize = (text: string): string[] =>
  text.normalize("NFD").replace(DIACRITICS, "").toLowerCase().match(WORD) ?? [];

const COMMON_TERM_MIN_CORPUS = 5;
const COMMON_TERM_SHARE = 0.8;

export interface TermStats {
  counts: ReadonlyMap<string, number>;
  length: number;
}

export const termStats = (tokens: readonly string[]): TermStats => {
  const counts = new Map<string, number>();
  for (const token of tokens) {
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return { counts, length: tokens.length };
};

export const inverseDocumentFrequency = (containing: number, total: number): number => {
  if (total >= COMMON_TERM_MIN_CORPUS && containing / total > COMMON_TERM_SHARE) {
    return 0;
  }
  return Math.max(0, Math.log(1 + (total - containing + 0.5) / (containing + 0.5)));
};

interface Weight {
  term: string;
  idf: number;
}

const weightsFor = (query: readonly string[], documents: readonly TermStats[]): Weight[] =>
  [...new Set(query)]
    .map((term) => {
      const containing = documents.filter((document) => document.counts.has(term)).length;
      return { term, idf: inverseDocumentFrequency(containing, documents.length) };
    })
    .filter((weight) => weight.idf > 0);

const saturation = (occurrences: number, length: number, averageLength: number): number =>
  (occurrences * (K1 + 1)) / (occurrences + K1 * (1 - B + (B * length) / averageLength));

export const bm25Stats = (query: readonly string[], documents: readonly TermStats[]): number[] => {
  const weights = weightsFor(query, documents);
  const averageLength =
    documents.reduce((total, document) => total + document.length, 0) /
    Math.max(1, documents.length);
  return documents.map((document) =>
    weights.reduce((score, { term, idf }) => {
      const occurrences = document.counts.get(term) ?? 0;
      return occurrences === 0
        ? score
        : score + idf * saturation(occurrences, document.length, averageLength);
    }, 0),
  );
};

export const bm25 = (
  query: readonly string[],
  documents: readonly (readonly string[])[],
): number[] => bm25Stats(query, documents.map(termStats));

export const cosine = (left: ArrayLike<number>, right: ArrayLike<number>): number => {
  if (left.length !== right.length || left.length === 0) {
    return 0;
  }
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    dot += a * b;
    leftNorm += a * a;
    rightNorm += b * b;
  }
  const norm = Math.sqrt(leftNorm) * Math.sqrt(rightNorm);
  return norm === 0 ? 0 : dot / norm;
};

export const rankedIndexes = (scores: readonly number[]): number[] =>
  scores
    .map((score, index) => ({ score, index }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score)
    .map((entry) => entry.index);

export const fuse = (rankings: readonly (readonly number[])[]): number[] => {
  const fused = new Map<number, number>();
  for (const ranking of rankings) {
    ranking.forEach((index, position) => {
      fused.set(index, (fused.get(index) ?? 0) + 1 / (RRF_K + position + 1));
    });
  }
  return [...fused.entries()].sort((left, right) => right[1] - left[1]).map(([index]) => index);
};
