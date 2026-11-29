import { describe, expect, it } from "vitest";

import { FAILURE_WINDOW_MS, OPEN_MS } from "../../src/llm/breaker";
import { capNewestFirst, modelHealthOf } from "../../src/observability/aggregate";

const NOW = 10_000_000;

describe("capNewestFirst", () => {
  it("keeps everything in time order when under the cap", () => {
    expect(capNewestFirst([3, 2, 1], 5)).toEqual({ rows: [1, 2, 3], truncated: false });
  });

  it("keeps everything when exactly at the cap", () => {
    expect(capNewestFirst([3, 2, 1], 3)).toEqual({ rows: [1, 2, 3], truncated: false });
  });

  it("drops the oldest rows and says so when over the cap", () => {
    expect(capNewestFirst([4, 3, 2, 1], 3)).toEqual({ rows: [2, 3, 4], truncated: true });
  });
});

describe("modelHealthOf", () => {
  it("reports nothing when every model is healthy", () => {
    expect(modelHealthOf({}, NOW)).toEqual([]);
  });

  it("reports an open circuit with the time it closes", () => {
    const openedAt = NOW - 1000;
    expect(
      modelHealthOf({ alpha: { failures: [openedAt, openedAt, openedAt], openedAt } }, NOW),
    ).toEqual([
      {
        model: "alpha",
        status: "open",
        recentFailures: 3,
        openedAt,
        closesAt: openedAt + OPEN_MS,
      },
    ]);
  });

  it("reports a circuit on trial after it has been open", () => {
    const openedAt = NOW - OPEN_MS - 1000;
    const [entry] = modelHealthOf({ alpha: { failures: [openedAt], openedAt } }, NOW);
    expect(entry).toMatchObject({ status: "trial", closesAt: null });
  });

  it("reports recent failures that have not opened the circuit", () => {
    const [entry] = modelHealthOf({ alpha: { failures: [NOW - 500], openedAt: null } }, NOW);
    expect(entry).toMatchObject({ status: "degraded", recentFailures: 1 });
  });

  it("drops circuits whose failures and trial are long past", () => {
    const old = NOW - OPEN_MS - FAILURE_WINDOW_MS - 1;
    expect(
      modelHealthOf(
        {
          alpha: { failures: [old], openedAt: old },
          beta: { failures: [old], openedAt: null },
        },
        NOW,
      ),
    ).toEqual([]);
  });

  it("lists open circuits before trials before degraded ones", () => {
    const state = {
      degraded: { failures: [NOW - 10], openedAt: null },
      trial: { failures: [], openedAt: NOW - OPEN_MS - 10 },
      open: { failures: [], openedAt: NOW - 10 },
    };
    expect(modelHealthOf(state, NOW).map((entry) => entry.model)).toEqual([
      "open",
      "trial",
      "degraded",
    ]);
  });
});
