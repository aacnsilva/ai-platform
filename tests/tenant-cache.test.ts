import { describe, expect, it } from "vitest";

import { createTenantCache } from "../src/tenants/tenant-cache";

const KNOWN = { maxEntries: 3, freshMs: 30_000 };
const MISSING = { maxEntries: 5, freshMs: 5000 };
const NOW = 1_000_000;

describe("tenant cache", () => {
  it("never lets a flood of unknown tenants push out a tenant that exists", () => {
    const cache = createTenantCache<string>(KNOWN, MISSING);
    cache.remember("real", "tenant", NOW);
    for (let index = 0; index < 10_000; index += 1) {
      cache.remember(`unknown-${String(index)}`, null, NOW + 1);
    }
    expect(cache.lookup("real", NOW + 2)).toEqual({ tenant: "tenant" });
    expect(cache.sizes()).toEqual({ known: 1, missing: MISSING.maxEntries });
  });

  it("caps each side on its own, dropping stale entries before fresh ones", () => {
    const cache = createTenantCache<string>(KNOWN, MISSING);
    cache.remember("a", "A", NOW - KNOWN.freshMs);
    cache.remember("b", "B", NOW);
    cache.remember("c", "C", NOW);
    cache.remember("d", "D", NOW);
    expect(cache.lookup("b", NOW)).toEqual({ tenant: "B" });
    expect(cache.lookup("d", NOW)).toEqual({ tenant: "D" });
    expect(cache.sizes().known).toBe(3);
  });

  it("drops the oldest entry when every entry is still fresh", () => {
    const cache = createTenantCache<string>(KNOWN, MISSING);
    for (const id of ["a", "b", "c", "d"]) {
      cache.remember(id, id.toUpperCase(), NOW);
    }
    expect(cache.lookup("a", NOW)).toBeUndefined();
    expect(cache.lookup("d", NOW)).toEqual({ tenant: "D" });
  });

  it("forgets a missing tenant sooner than a known one", () => {
    const cache = createTenantCache<string>(KNOWN, MISSING);
    cache.remember("gone", null, NOW);
    cache.remember("here", "H", NOW);
    expect(cache.lookup("gone", NOW + MISSING.freshMs - 1)).toEqual({ tenant: null });
    expect(cache.lookup("gone", NOW + MISSING.freshMs)).toBeUndefined();
    expect(cache.lookup("here", NOW + MISSING.freshMs)).toEqual({ tenant: "H" });
    expect(cache.lookup("here", NOW + KNOWN.freshMs)).toBeUndefined();
  });

  it("moves a tenant between sides when it is created or deleted", () => {
    const cache = createTenantCache<string>(KNOWN, MISSING);
    cache.remember("t", null, NOW);
    cache.remember("t", "T", NOW + 1);
    expect(cache.lookup("t", NOW + 1)).toEqual({ tenant: "T" });
    cache.remember("t", null, NOW + 2);
    expect(cache.lookup("t", NOW + 2)).toEqual({ tenant: null });
    expect(cache.sizes()).toEqual({ known: 0, missing: 1 });
  });
});
