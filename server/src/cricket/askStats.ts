import type { BallMessage, MatchTeams, PlayerRef } from "./types.js";

export interface AskBatterStats {
  player: PlayerRef;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
}

export interface AskBowlerStats {
  player: PlayerRef;
  legalBalls: number;
  runs: number;
  wickets: number;
  wides: number;
  noBalls: number;
}

export interface AskInningsStats {
  innings: 1 | 2;
  runs: number;
  wickets: number;
  legalBalls: number;
  deliveries: number;
  illegalDeliveries: number;
  overs: string;
  runRate: number;
  fours: number;
  sixes: number;
  extras: { wides: number; noBalls: number; byes: number; legByes: number; total: number };
  batters: AskBatterStats[];
  bowlers: AskBowlerStats[];
  overRuns: Record<number, number>;
  lastWicket: { batter: PlayerRef; runs: number; wickets: number; overs: string } | null;
}

function legalOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function calculateInningsStats(
  balls: readonly BallMessage[],
  innings: 1 | 2,
): AskInningsStats {
  const inningsBalls = balls.filter((ball) => ball.innings === innings);
  const batters = new Map<string, AskBatterStats>();
  const bowlers = new Map<string, AskBowlerStats>();
  const overRuns: Record<number, number> = {};
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;
  const extras = { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 };
  let lastWicket: AskInningsStats["lastWicket"] = null;

  for (const ball of inningsBalls) {
    runs += ball.totalRuns;
    overRuns[ball.over] = (overRuns[ball.over] ?? 0) + ball.totalRuns;
    if (ball.legal) legalBalls += 1;

    const batter = batters.get(ball.batter.id) ?? {
      player: ball.batter,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      out: false,
    };
    batter.runs += ball.runsOffBat;
    if (ball.extraType !== "wide") batter.balls += 1;
    if (ball.runsOffBat === 4) {
      batter.fours += 1;
      fours += 1;
    }
    if (ball.runsOffBat === 6) {
      batter.sixes += 1;
      sixes += 1;
    }
    if (ball.wicket) {
      batter.out = true;
      wickets += 1;
      lastWicket = {
        batter: ball.wicket.batter,
        runs,
        wickets,
        overs: ball.score.overs,
      };
    }
    batters.set(ball.batter.id, batter);

    const bowler = bowlers.get(ball.bowler.id) ?? {
      player: ball.bowler,
      legalBalls: 0,
      runs: 0,
      wickets: 0,
      wides: 0,
      noBalls: 0,
    };
    if (ball.legal) bowler.legalBalls += 1;
    const byeRuns = ball.extraType === "bye" || ball.extraType === "legbye" ? ball.extraRuns : 0;
    bowler.runs += ball.totalRuns - byeRuns;
    if (ball.extraType === "wide") {
      bowler.wides += ball.extraRuns;
      extras.wides += ball.extraRuns;
    } else if (ball.extraType === "noball") {
      bowler.noBalls += ball.extraRuns;
      extras.noBalls += ball.extraRuns;
    } else if (ball.extraType === "bye") {
      extras.byes += ball.extraRuns;
    } else if (ball.extraType === "legbye") {
      extras.legByes += ball.extraRuns;
    }
    extras.total += ball.extraRuns;
    if (ball.wicket?.bowlerCredited) bowler.wickets += 1;
    bowlers.set(ball.bowler.id, bowler);
  }

  return {
    innings,
    runs,
    wickets,
    legalBalls,
    deliveries: inningsBalls.length,
    illegalDeliveries: inningsBalls.length - legalBalls,
    overs: legalOvers(legalBalls),
    runRate: legalBalls === 0 ? 0 : Number(((runs / legalBalls) * 6).toFixed(2)),
    fours,
    sixes,
    extras,
    batters: [...batters.values()],
    bowlers: [...bowlers.values()],
    overRuns,
    lastWicket,
  };
}

export function inningsTeamNames(teams: MatchTeams, battingTeamId: string): {
  batting: string;
  bowling: string;
} {
  const battingTeam = teams.home.id === battingTeamId ? teams.home : teams.away;
  const bowlingTeam = teams.home.id === battingTeamId ? teams.away : teams.home;
  return { batting: battingTeam.name, bowling: bowlingTeam.name };
}
