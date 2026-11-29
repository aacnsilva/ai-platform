const HEADING = /^(#{1,6})\s+\S/;
const TRAIL_SEPARATOR = " > ";

const splitLong = (paragraph: string, maxChars: number): string[] => {
  const pieces: string[] = [];
  let rest = paragraph;
  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars);
    const sentenceEnd = Math.max(window.lastIndexOf(". "), window.lastIndexOf("\n"));
    const wordEnd = window.lastIndexOf(" ");
    const cut = sentenceEnd > maxChars / 2 ? sentenceEnd + 1 : wordEnd > 0 ? wordEnd : maxChars;
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  return rest === "" ? pieces : [...pieces, rest];
};

interface Heading {
  level: number;
  line: string;
}

interface Draft {
  chunks: string[];
  trail: Heading[];
  current: string;
}

const enter = (trail: readonly Heading[], heading: Heading): Heading[] => [
  ...trail.filter((outer) => outer.level < heading.level),
  heading,
];

const headingOf = (line: string): Heading | null => {
  const marks = HEADING.exec(line)?.[1];
  return marks === undefined ? null : { level: marks.length, line };
};

const flush = (draft: Draft): void => {
  if (draft.current.trim() !== "") {
    draft.chunks.push(draft.current.trim());
  }
  draft.current = "";
};

const contextFor = (trail: readonly Heading[], piece: string): readonly Heading[] => {
  const innermost = trail.at(-1);
  return innermost !== undefined && piece.startsWith(innermost.line) ? trail.slice(0, -1) : trail;
};

const startWith = (draft: Draft, piece: string): string => {
  const context = contextFor(draft.trail, piece);
  return context.length === 0
    ? piece
    : `${context.map((heading) => heading.line).join(TRAIL_SEPARATOR)}\n${piece}`;
};

const add = (draft: Draft, piece: string, maxChars: number): void => {
  if (draft.current !== "" && draft.current.length + piece.length + 2 > maxChars) {
    flush(draft);
  }
  draft.current = draft.current === "" ? startWith(draft, piece) : `${draft.current}\n\n${piece}`;
};

export const chunkText = (text: string, maxChars: number): string[] => {
  const draft: Draft = { chunks: [], trail: [], current: "" };
  const paragraphs = text
    .replaceAll("\r\n", "\n")
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== "");
  for (const paragraph of paragraphs) {
    const heading = headingOf(paragraph.split("\n", 1)[0] ?? "");
    if (heading !== null) {
      flush(draft);
      draft.trail = enter(draft.trail, heading);
    }
    for (const piece of splitLong(paragraph, maxChars)) {
      add(draft, piece, maxChars);
    }
  }
  flush(draft);
  return draft.chunks;
};
