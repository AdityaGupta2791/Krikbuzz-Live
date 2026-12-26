import { describe, expect, it } from "vitest";
import type { InningsSummary } from "../api/inningsSummary.js";
import { summariesForCycle } from "./inningsSummaryView.js";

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
