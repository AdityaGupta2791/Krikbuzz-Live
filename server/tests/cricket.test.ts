import { describe, expect, it } from "vitest";
import { generateTemplateCommentary } from "../src/cricket/commentary.js";
import {
  applyDelivery,
  buildScorecard,
  buildScoreSummary,
  computeRunRate,
  createInitialMatchState,
  formatOvers,
  getActiveInnings,
  MAX_LEGAL_BALLS,
  MAX_WICKETS,
  summarizeBalls,
} from "../src/cricket/rules.js";
import type { BallMessage, ScriptDelivery } from "../src/cricket/types.js";
import {
  DEMO_TEAMS,
  generateDemoScript,
} from "../src/simulator/scriptGenerator.js";

function normal(runsOffBat: number, bowlerId?: string): ScriptDelivery {
  return {
    runsOffBat,
    extraType: null,
    extraRuns: 0,
    wicket: null,
    ...(bowlerId ? { bowlerId } : {}),
  };
}

describe("cricket rules", () => {
  it("formats overs and run rate correctly", () => {
    expect(formatOvers(0)).toBe("0.0");
    expect(formatOvers(1)).toBe("0.1");
    expect(formatOvers(6)).toBe("1.0");
    expect(formatOvers(27)).toBe("4.3");
    expect(formatOvers(120)).toBe("20.0");

    expect(computeRunRate(10, 0)).toBe(0);
    expect(computeRunRate(47, 27)).toBe(10.44);
    expect(computeRunRate(180, 120)).toBe(9);
  });

  it("handles wides without counting a legal ball or ball faced, and swaps strike on odd extra runs", () => {
    const start = createInitialMatchState(DEMO_TEAMS);
    const first = applyDelivery(start, DEMO_TEAMS, {
      runsOffBat: 0,
      extraType: "wide",
      extraRuns: 1,
      wicket: null,
    });

    const innings1 = getActiveInnings(first.nextState);
    expect(first.outcome.legal).toBe(false);
    expect(first.outcome.over).toBe(1);
    expect(first.outcome.ball).toBe(1);
    expect(first.outcome.score.overs).toBe("0.0");
    expect(first.outcome.score.runs).toBe(1);
    expect(innings1.strikerId).toBe("s1");
    expect(innings1.batters.s1?.balls).toBe(0);
    expect(innings1.extras.wides).toBe(1);
    expect(innings1.bowlers.k7?.runs).toBe(1);
    expect(innings1.bowlers.k7?.wides).toBe(1);
    expect(innings1.bowlers.k7?.legalBalls).toBe(0);

    // Wide + 1 run run (2 total wides) -> strike rotates.
    const second = applyDelivery(first.nextState, DEMO_TEAMS, {
      runsOffBat: 0,
      extraType: "wide",
      extraRuns: 2,
      wicket: null,
    });
    const innings2 = getActiveInnings(second.nextState);
    expect(innings2.runs).toBe(3);
    expect(innings2.legalBalls).toBe(0);
    expect(innings2.strikerId).toBe("s2");
    expect(innings2.nonStrikerId).toBe("s1");
    expect(innings2.extras.wides).toBe(3);
  });

  it("handles no-balls and enforces free hit rules", () => {
    const start = createInitialMatchState(DEMO_TEAMS);
    const noBall = applyDelivery(start, DEMO_TEAMS, {
      runsOffBat: 4,
      extraType: "noball",
      extraRuns: 1,
      wicket: null,
    });

    const afterNb = getActiveInnings(noBall.nextState);
    expect(noBall.outcome.legal).toBe(false);
    expect(noBall.outcome.totalRuns).toBe(5);
    expect(afterNb.legalBalls).toBe(0);
    expect(afterNb.freeHit).toBe(true);
    expect(afterNb.batters.s1?.runs).toBe(4);
    expect(afterNb.batters.s1?.balls).toBe(1);
    expect(afterNb.batters.s1?.fours).toBe(1);
    expect(afterNb.bowlers.k7?.runs).toBe(5);
    expect(afterNb.bowlers.k7?.noBalls).toBe(1);
    expect(afterNb.extras.noBalls).toBe(1);

    // Free hit persists through a wide.
    const wideOnFreeHit = applyDelivery(noBall.nextState, DEMO_TEAMS, {
      runsOffBat: 0,
      extraType: "wide",
      extraRuns: 1,
      wicket: null,
    });
    expect(wideOnFreeHit.outcome.freeHit).toBe(true);
    expect(getActiveInnings(wideOnFreeHit.nextState).freeHit).toBe(true);

    // Non-run-out wicket on a free hit is ignored and clears the free hit.
    const bowledOnFreeHit = applyDelivery(wideOnFreeHit.nextState, DEMO_TEAMS, {
      runsOffBat: 0,
      extraType: null,
      extraRuns: 0,
      wicket: { kind: "bowled" },
    });
    expect(bowledOnFreeHit.outcome.freeHit).toBe(true);
    expect(bowledOnFreeHit.outcome.wicket).toBeNull();
    expect(getActiveInnings(bowledOnFreeHit.nextState).wickets).toBe(0);
    expect(getActiveInnings(bowledOnFreeHit.nextState).freeHit).toBe(false);

    // Run out IS allowed on a free hit and is not credited to the bowler.
    const anotherNb = applyDelivery(bowledOnFreeHit.nextState, DEMO_TEAMS, {
      runsOffBat: 0,
      extraType: "noball",
      extraRuns: 1,
      wicket: null,
    });
    const runOutOnFreeHit = applyDelivery(anotherNb.nextState, DEMO_TEAMS, {
      runsOffBat: 0,
      extraType: null,
      extraRuns: 0,
      wicket: { kind: "run_out", fielderId: "k8" },
    });
    expect(runOutOnFreeHit.outcome.wicket?.kind).toBe("run_out");
    expect(runOutOnFreeHit.outcome.wicket?.bowlerCredited).toBe(false);
    expect(getActiveInnings(runOutOnFreeHit.nextState).wickets).toBe(1);
    expect(getActiveInnings(runOutOnFreeHit.nextState).bowlers.k7?.wickets).toBe(0);
    expect(getActiveInnings(runOutOnFreeHit.nextState).freeHit).toBe(false);
  });

  it("handles byes and leg-byes without charging the batter or bowler", () => {
    const start = createInitialMatchState(DEMO_TEAMS);
    const bye = applyDelivery(start, DEMO_TEAMS, {
      runsOffBat: 0,
      extraType: "bye",
      extraRuns: 1,
      wicket: null,
    });

    const afterBye = getActiveInnings(bye.nextState);
    expect(bye.outcome.legal).toBe(true);
    expect(afterBye.runs).toBe(1);
    expect(afterBye.legalBalls).toBe(1);
    expect(afterBye.extras.byes).toBe(1);
    expect(afterBye.batters.s1?.runs).toBe(0);
    expect(afterBye.batters.s1?.balls).toBe(1);
    expect(afterBye.bowlers.k7?.runs).toBe(0);
    expect(afterBye.bowlers.k7?.legalBalls).toBe(1);
    expect(afterBye.strikerId).toBe("s2");

    const legBye = applyDelivery(bye.nextState, DEMO_TEAMS, {
      runsOffBat: 0,
      extraType: "legbye",
      extraRuns: 2,
      wicket: null,
    });
    const afterLegBye = getActiveInnings(legBye.nextState);
    expect(afterLegBye.runs).toBe(3);
    expect(afterLegBye.legalBalls).toBe(2);
    expect(afterLegBye.extras.legByes).toBe(2);
    expect(afterLegBye.bowlers.k7?.runs).toBe(0);
    expect(afterLegBye.strikerId).toBe("s2");
  });

  it("rotates strike on odd runs and at end of over, and records maidens", () => {
    let state = createInitialMatchState(DEMO_TEAMS);
    // Maiden over: 6 dots
    for (let i = 0; i < 6; i += 1) {
      const result = applyDelivery(state, DEMO_TEAMS, normal(0, "k7"));
      state = result.nextState;
      if (i < 5) {
        expect(result.outcome.overEnded).toBe(false);
      } else {
        expect(result.outcome.overEnded).toBe(true);
        expect(result.outcome.over).toBe(1);
        expect(result.outcome.ball).toBe(6);
        expect(result.outcome.score.overs).toBe("1.0");
      }
    }

    const afterOver1 = getActiveInnings(state);
    expect(afterOver1.bowlers.k7?.maidens).toBe(1);
    expect(afterOver1.strikerId).toBe("s2");
    expect(afterOver1.nonStrikerId).toBe("s1");

    // Over 2: 5 dots, then 1 run on ball 6 -> strike swaps twice, so s2 retains strike.
    for (let i = 0; i < 5; i += 1) {
      state = applyDelivery(state, DEMO_TEAMS, normal(0, "k8")).nextState;
    }
    const lastBall = applyDelivery(state, DEMO_TEAMS, normal(1, "k8"));
    const afterOver2 = getActiveInnings(lastBall.nextState);
    expect(afterOver2.bowlerId).toBe("k8");
    expect(afterOver2.strikerId).toBe("s2");
    expect(afterOver2.bowlers.k8?.maidens).toBe(0);
    expect(afterOver2.bowlers.k8?.runs).toBe(1);
  });

  it("ends innings on all out (10 wickets) and sets target for second innings", () => {
    let state = createInitialMatchState(DEMO_TEAMS);
    for (let w = 0; w < MAX_WICKETS; w += 1) {
      const result = applyDelivery(state, DEMO_TEAMS, {
        runsOffBat: 0,
        extraType: null,
        extraRuns: 0,
        wicket: { kind: "caught", fielderId: "k8" },
      });
      state = result.nextState;
      if (w < MAX_WICKETS - 1) {
        expect(result.outcome.inningsEnded).toBe(false);
      } else {
        expect(result.outcome.inningsEnded).toBe(true);
        expect(result.outcome.matchEnded).toBe(false);
        expect(result.outcome.score.target).toBeNull();
      }
    }

    expect(state.status).toBe("innings_break");
    expect(getActiveInnings(state).wickets).toBe(10);

    // First ball of innings 2 transitions cleanly and sets target = 1.
    const chaseStart = applyDelivery(state, DEMO_TEAMS, normal(0));
    expect(chaseStart.nextState.status).toBe("live");
    expect(chaseStart.outcome.innings).toBe(2);
    expect(chaseStart.outcome.score.target).toBe(1);
  });

  it("ends the match immediately on a successful chase", () => {
    let state = createInitialMatchState(DEMO_TEAMS);
    // Score 4 runs in innings 1, then bowl out rest of 20 overs with dots.
    state = applyDelivery(state, DEMO_TEAMS, normal(4)).nextState;
    for (let i = 1; i < MAX_LEGAL_BALLS; i += 1) {
      state = applyDelivery(state, DEMO_TEAMS, normal(0)).nextState;
    }
    expect(state.status).toBe("innings_break");
    expect(buildScoreSummary(state).runs).toBe(4);

    // Chase target of 5 with a single six.
    const chaseWin = applyDelivery(state, DEMO_TEAMS, normal(6));
    expect(chaseWin.outcome.innings).toBe(2);
    expect(chaseWin.outcome.score.target).toBe(5);
    expect(chaseWin.outcome.score.runs).toBe(6);
    expect(chaseWin.outcome.inningsEnded).toBe(true);
    expect(chaseWin.outcome.matchEnded).toBe(true);
    expect(chaseWin.nextState.status).toBe("completed");
    expect(chaseWin.nextState.result).toBe("Coastal Kings won by 10 wickets");
  });

  it("generates a deterministic, realistic demo script whose scoreboard matches summed balls", () => {
    const scriptA = generateDemoScript();
    const scriptB = generateDemoScript();
    expect(scriptA).toEqual(scriptB);
    expect(scriptA.deliveries.length).toBeGreaterThan(180);
    expect(scriptA.deliveries.length).toBeLessThan(300);

    let state = createInitialMatchState(scriptA.teams);
    const inningsBalls: Record<1 | 2, Pick<BallMessage, "legal" | "totalRuns" | "wicket">[]> = {
      1: [],
      2: [],
    };
    let sawWide = false;
    let sawNoBall = false;
    let sawByeOrLegBye = false;
    let sawWicket = false;

    for (const delivery of scriptA.deliveries) {
      const { nextState, outcome } = applyDelivery(state, scriptA.teams, delivery);
      state = nextState;
      inningsBalls[outcome.innings].push(outcome);

      if (outcome.extraType === "wide") sawWide = true;
      if (outcome.extraType === "noball") sawNoBall = true;
      if (outcome.extraType === "bye" || outcome.extraType === "legbye") sawByeOrLegBye = true;
      if (outcome.wicket) sawWicket = true;

      const sum = summarizeBalls(inningsBalls[outcome.innings]);
      expect(outcome.score.runs).toBe(sum.runs);
      expect(outcome.score.wickets).toBe(sum.wickets);
      expect(outcome.score.legalBalls).toBe(sum.legalBalls);
      expect(outcome.score.overs).toBe(sum.overs);
      expect(outcome.score.runRate).toBe(sum.runRate);

      const line = generateTemplateCommentary(outcome);
      expect(line.length).toBeGreaterThan(10);
    }

    expect(state.status).toBe("completed");
    expect(state.result).toBeTruthy();
    expect(sawWide).toBe(true);
    expect(sawNoBall).toBe(true);
    expect(sawByeOrLegBye).toBe(true);
    expect(sawWicket).toBe(true);

    const scorecard = buildScorecard(state, scriptA.teams);
    expect(scorecard.innings).toHaveLength(2);
    expect(scorecard.result).toBe(state.result);
  });
});
