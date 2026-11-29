import { describe, expect, it } from "vitest";

import type { CorpusDocument } from "../../src/admin/search-report";
import { headingOf, isVisibleTo, reportHits } from "../../src/admin/search-report";

const corpus: CorpusDocument[] = [
  {
    id: "billing",
    title: "Billing",
    plans: null,
    tags: ["account"],
    texts: ["# Refunds\nRefunds are paid within five days.", "Invoices are monthly."],
  },
  {
    id: "secret",
    title: "Premium guide",
    plans: ["pro"],
    tags: null,
    texts: ["Refunds for pro accounts are instant."],
  },
];

describe("search report", () => {
  it("finds the first markdown heading of a passage", () => {
    expect(headingOf("intro\n## Getting started  \nbody")).toBe("Getting started");
    expect(headingOf("no heading here")).toBeNull();
  });

  it("applies the same plan and tag visibility as the search", () => {
    const [open, premium] = corpus;
    if (open === undefined || premium === undefined) {
      throw new Error("missing fixture");
    }
    expect(isVisibleTo(open, { query: "", plan: null })).toBe(true);
    expect(isVisibleTo(premium, { query: "", plan: null })).toBe(false);
    expect(isVisibleTo(premium, { query: "", plan: "pro" })).toBe(true);
    expect(isVisibleTo(open, { query: "", plan: null, tags: ["other"] })).toBe(false);
    expect(isVisibleTo(premium, { query: "", plan: "pro", tags: ["other"] })).toBe(true);
  });

  it("ranks hits in the order given and adds their keyword score, heading, tags and plans", () => {
    const hits = [
      {
        documentId: "secret",
        title: "Premium guide",
        text: "Refunds for pro accounts are instant.",
      },
      {
        documentId: "billing",
        title: "Billing",
        text: "# Refunds\nRefunds are paid within five days.",
      },
    ];
    const report = reportHits(hits, corpus, { query: "refunds", plan: "pro" });
    expect(report.map((hit) => [hit.rank, hit.docId, hit.heading])).toEqual([
      [1, "secret", null],
      [2, "billing", "Refunds"],
    ]);
    expect(report[0]).toMatchObject({ plans: ["pro"], tags: null });
    expect(report[1]).toMatchObject({ plans: null, tags: ["account"] });
    expect(report.every((hit) => hit.score > 0)).toBe(true);
  });

  it("scores a hit that matched only by meaning as zero", () => {
    const hits = [{ documentId: "billing", title: "Billing", text: "Invoices are monthly." }];
    const [hit] = reportHits(hits, corpus, { query: "refunds", plan: null });
    expect(hit?.score).toBe(0);
  });
});
