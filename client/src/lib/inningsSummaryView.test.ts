import { describe, expect, it } from "vitest";
import type { InningsSummary } from "../api/inningsSummary.js";
import { mergeInningsSummary, summariesForCycle } from "./inningsSummaryView.js";

function summary(cycle: number, innings: 1 | 2): InningsSummary {
  return {
    matchId: "demo",
    cycle,
    innings,
    battingTeam: innings === 1 ? "Deccan Strikers" : "Coastal Kings",
    summary: `Innings ${innings} finished.`,
    highlights: ["Highlight one.", "Highlight two.", "Highlight three."],
    source: "template",
    createdAt: "2026-12-26T12:00:00.000Z",
  };
}

describe("current-cycle innings summary display", () => {
  it("does not replace a newer AI summary with a stale template response", () => {
    const aiSummary = { ...summary(8, 1), source: "ai" as const, createdAt: "2026-12-26T12:02:00.000Z" };
    const oldTemplate = { ...summary(8, 1), createdAt: "2026-12-26T12:01:00.000Z" };

    expect(mergeInningsSummary([aiSummary], oldTemplate)).toEqual([aiSummary]);
  });

  it("upserts a summary and retains a maximum of twenty cycles and innings", () => {
    const current = Array.from({ length: 20 }, (_, index) => summary(index + 1, 1));
    const merged = mergeInningsSummary(current, summary(21, 1));

    expect(merged).toHaveLength(20);
    expect(merged[0]).toEqual(summary(21, 1));
    expect(merged.at(-1)?.cycle).toBe(2);
  });

  it("hides completed summaries from earlier cycles", () => {
    expect(summariesForCycle([summary(7, 2), summary(8, 1)], 8)).toEqual([summary(8, 1)]);
  });

  it("shows both completed innings in innings order for the active cycle", () => {
    expect(summariesForCycle([summary(8, 2), summary(7, 1), summary(8, 1)], 8)).toEqual([
      summary(8, 1),
      summary(8, 2),
    ]);
  });

  it("shows no summary while the active cycle has no completed innings", () => {
    expect(summariesForCycle([summary(7, 1), summary(7, 2)], 8)).toEqual([]);
  });
});
