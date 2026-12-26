import { describe, expect, it } from "vitest";
import type { BallMessage } from "../api/match.js";
import { scoreAnnouncementsForBalls } from "./scoreAnnouncements.js";

function ball(overrides: Partial<BallMessage> = {}): BallMessage {
  return {
    type: "ball",
    seq: 1,
    matchId: "demo",
    cycle: 1,
    innings: 1,
    over: 1,
    ball: 1,
    legal: true,
    batter: { id: "batter-1", name: "A. Batter" },
    nonStriker: { id: "batter-2", name: "B. Batter" },
    bowler: { id: "bowler-1", name: "C. Bowler" },
    runsOffBat: 0,
    extraType: null,
    extraRuns: 0,
    totalRuns: 0,
    freeHit: false,
    wicket: null,
    score: { runs: 0, wickets: 0, overs: "0.1", legalBalls: 1, runRate: 0, target: null },
    commentary: "",
    commentarySource: "template",
    ts: "2026-12-26T00:00:00.000Z",
    ...overrides,
  };
}

describe("score announcements", () => {
  it("does not announce ordinary dot balls or singles", () => {
    expect(scoreAnnouncementsForBalls([
      ball(),
      ball({ seq: 2, ball: 2, runsOffBat: 1, totalRuns: 1 }),
    ])).toBe("");
  });

  it("announces boundaries, wickets, and legal over endings with server scores", () => {
    const boundary = ball({
      runsOffBat: 4,
      totalRuns: 4,
      score: { runs: 4, wickets: 0, overs: "0.1", legalBalls: 1, runRate: 24, target: null },
    });
    const wicket = ball({
      seq: 2,
      ball: 2,
      wicket: {
        kind: "bowled",
        batter: { id: "batter-1", name: "A. Batter" },
        bowlerCredited: true,
      },
      score: { runs: 4, wickets: 1, overs: "0.2", legalBalls: 2, runRate: 12, target: null },
    });
    const endOfOver = ball({
      seq: 3,
      ball: 6,
      legal: true,
      score: { runs: 12, wickets: 1, overs: "1.0", legalBalls: 6, runRate: 12, target: null },
    });

    expect(scoreAnnouncementsForBalls([boundary, wicket, endOfOver])).toBe(
      "A. Batter hits a four. Score 4/0 after 0.1 overs. A. Batter is out. Score 4/1 after 0.2 overs. End of over 1. Score 12/1 after 1.0 overs.",
    );
  });

  it("does not announce an over end for an illegal delivery labeled ball six", () => {
    expect(scoreAnnouncementsForBalls([ball({ ball: 6, legal: false, extraType: "wide", extraRuns: 1, totalRuns: 1 })])).toBe("");
  });
});
