const ETAG_HEX_CHARS = 32;

export interface Preconditions {
  ifMatch: string | null;
  ifNoneMatch: string | null;
}

export type PreconditionFailure = "already_exists" | "conflict";

export const NO_PRECONDITIONS: Preconditions = { ifMatch: null, ifNoneMatch: null };

const hex = (buffer: ArrayBuffer): string =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");

export const etagOf = async (serialized: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(serialized));
  return `"${hex(digest).slice(0, ETAG_HEX_CHARS)}"`;
};

const tagsIn = (header: string): string[] =>
  header
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => tag !== "");

const listed = (header: string, current: string | null): boolean =>
  current !== null && tagsIn(header).some((tag) => tag === "*" || tag === current);

export const preconditionsOf = (headers: Headers): Preconditions => ({
  ifMatch: headers.get("if-match"),
  ifNoneMatch: headers.get("if-none-match"),
});

export const failedPrecondition = (
  conditions: Preconditions,
  current: string | null,
): PreconditionFailure | null => {
  if (conditions.ifNoneMatch !== null && listed(conditions.ifNoneMatch, current)) {
    return "already_exists";
  }
  if (conditions.ifMatch !== null && !listed(conditions.ifMatch, current)) {
    return "conflict";
  }
  return null;
};
