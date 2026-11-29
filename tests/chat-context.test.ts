import { describe, expect, it } from "vitest";

import { readContext } from "../src/gateway/chat-body";
import { Rejection } from "../src/http/respond";
import type { ContextField } from "../src/tenants/schema";

const field = (overrides: Partial<ContextField> = {}): ContextField => ({
  name: "locale",
  label: "Locale",
  kind: "text",
  required: true,
  pattern: "^[a-z]{2}$",
  maxChars: 80,
  maxItems: 20,
  ...overrides,
});

const codeOf = (work: () => unknown): string => {
  try {
    work();
  } catch (error) {
    return error instanceof Rejection ? error.code : "threw something else";
  }
  return "accepted";
};

describe("context fields", () => {
  it("matches a field's pattern without regard to case, as the schema and gate do", () => {
    expect(readContext([field()], { locale: "EN" })).toEqual({ locale: "EN" });
    expect(readContext([field({ kind: "list" })], { locale: ["Pt", "en"] })).toEqual({
      locale: ["Pt", "en"],
    });
  });

  it("still refuses a value the pattern does not match", () => {
    expect(codeOf(() => readContext([field()], { locale: "eng" }))).toBe("bad_context");
  });
});
