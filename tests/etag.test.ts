import { describe, expect, it } from "vitest";

import { etagOf, failedPrecondition, NO_PRECONDITIONS, preconditionsOf } from "../src/tenants/etag";

describe("tenant etag", () => {
  it("is the same for the same document and different for another", async () => {
    const first = await etagOf('{"id":"a"}');
    expect(first).toMatch(/^"[0-9a-f]{32}"$/);
    expect(await etagOf('{"id":"a"}')).toBe(first);
    expect(await etagOf('{"id":"b"}')).not.toBe(first);
  });

  it("lets a save through when the caller states no precondition", () => {
    expect(failedPrecondition(NO_PRECONDITIONS, null)).toBeNull();
    expect(failedPrecondition(NO_PRECONDITIONS, '"abc"')).toBeNull();
  });

  it("refuses to create over a tenant that already exists", () => {
    const create = { ifMatch: null, ifNoneMatch: "*" };
    expect(failedPrecondition(create, null)).toBeNull();
    expect(failedPrecondition(create, '"abc"')).toBe("already_exists");
  });

  it("refuses to overwrite a tenant someone else changed since it was read", () => {
    const update = { ifMatch: '"abc"', ifNoneMatch: null };
    expect(failedPrecondition(update, '"abc"')).toBeNull();
    expect(failedPrecondition(update, '"def"')).toBe("conflict");
    expect(failedPrecondition(update, null)).toBe("conflict");
    expect(failedPrecondition({ ifMatch: '"x", "abc"', ifNoneMatch: null }, '"abc"')).toBeNull();
    expect(failedPrecondition({ ifMatch: "*", ifNoneMatch: null }, null)).toBe("conflict");
  });

  it("reads both headers from the request", () => {
    const headers = new Headers({ "if-match": '"abc"', "if-none-match": "*" });
    expect(preconditionsOf(headers)).toEqual({ ifMatch: '"abc"', ifNoneMatch: "*" });
    expect(preconditionsOf(new Headers())).toEqual(NO_PRECONDITIONS);
  });
});
