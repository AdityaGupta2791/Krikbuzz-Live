import type { BallMessage, MatchTeams } from "./types.js";
import { formatOvers } from "./rules.js";

export interface InningsSummaryBatterFact {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
}

export interface InningsSummaryBowlerFact {
  name: string;
  wickets: number;
  runs: number;
  legalBalls: number;
  overs: string;
  economy: number;
}

export interface InningsSummaryFacts {
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  topBatters: InningsSummaryBatterFact[];
  bestBowler: InningsSummaryBowlerFact | null;
  biggestOver: { overs: number[]; runs: number } | null;
  fours: number;
  sixes: number;
  boundaries: number;
}

export type InningsSummarySource = "ai" | "template";

export interface InningsSummaryContent {
  summary: string;
  highlights: string[];
  source: InningsSummarySource;
}

export interface InningsSummaryRecord extends InningsSummaryContent {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  factsHash: string;
  createdAt: string;
}

interface MutableBatterFact extends InningsSummaryBatterFact {
  id: string;
}

interface MutableBowlerFact extends InningsSummaryBowlerFact {
  id: string;
}

function teamNames(teams: MatchTeams, battingTeamId: string): { batting: string; bowling: string } {
  const battingTeam = teams.home.id === battingTeamId ? teams.home : teams.away;
  const bowlingTeam = teams.home.id === battingTeamId ? teams.away : teams.home;
  return { batting: battingTeam.name, bowling: bowlingTeam.name };
}

export function calculateInningsSummaryFacts(
  balls: readonly BallMessage[],
  innings: 1 | 2,
  battingTeamId: string,
  teams: MatchTeams,
): InningsSummaryFacts {
  const inningsBalls = balls.filter((ball) => ball.innings === innings);
  const batters = new Map<string, MutableBatterFact>();
  const bowlers = new Map<string, MutableBowlerFact>();
  const runsByOver = new Map<number, number>();
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;

  for (const ball of inningsBalls) {
    runs += ball.totalRuns;
    runsByOver.set(ball.over, (runsByOver.get(ball.over) ?? 0) + ball.totalRuns);
    if (ball.legal) legalBalls += 1;

    const batter = batters.get(ball.batter.id) ?? {
      id: ball.batter.id,
      name: ball.batter.name,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
    };
    batter.runs += ball.runsOffBat;
    if (ball.extraType !== "wide") batter.balls += 1;
    if (ball.runsOffBat === 4) {
      batter.fours += 1;
      fours += 1;
    } else if (ball.runsOffBat === 6) {
      batter.sixes += 1;
      sixes += 1;
    }
    batters.set(ball.batter.id, batter);

    const bowler = bowlers.get(ball.bowler.id) ?? {
      id: ball.bowler.id,
      name: ball.bowler.name,
      wickets: 0,
      runs: 0,
      legalBalls: 0,
      overs: "0.0",
      economy: 0,
    };
    if (ball.legal) bowler.legalBalls += 1;
    const byeRuns = ball.extraType === "bye" || ball.extraType === "legbye" ? ball.extraRuns : 0;
    bowler.runs += ball.totalRuns - byeRuns;
    if (ball.wicket?.bowlerCredited) bowler.wickets += 1;
    bowlers.set(ball.bowler.id, bowler);

    if (ball.wicket) wickets += 1;
  }

  const topBatters = [...batters.values()]
    .sort((left, right) => right.runs - left.runs || left.name.localeCompare(right.name))
    .slice(0, 2)
    .map(({ name, runs: batterRuns, balls, fours: batterFours, sixes: batterSixes }) => ({
      name,
      runs: batterRuns,
      balls,
      fours: batterFours,
      sixes: batterSixes,
    }));
  const bowlerFacts = [...bowlers.values()].map((bowler) => {
    const overs = formatOvers(bowler.legalBalls);
    return {
      name: bowler.name,
      wickets: bowler.wickets,
      runs: bowler.runs,
      legalBalls: bowler.legalBalls,
      overs,
      economy: bowler.legalBalls === 0
        ? 0
        : Number(((bowler.runs / bowler.legalBalls) * 6).toFixed(2)),
    };
  });
  const bestBowler = bowlerFacts
    .sort((left, right) => right.wickets - left.wickets || left.runs - right.runs || left.name.localeCompare(right.name))[0] ?? null;

  const biggestRuns = Math.max(0, ...runsByOver.values());
  const biggestOvers = [...runsByOver.entries()]
    .filter(([, overRuns]) => overRuns === biggestRuns)
    .map(([over]) => over)
    .sort((left, right) => left - right);
  const names = teamNames(teams, battingTeamId);

  return {
    battingTeam: names.batting,
    bowlingTeam: names.bowling,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    topBatters,
    bestBowler,
    biggestOver: biggestOvers.length > 0 ? { overs: biggestOvers, runs: biggestRuns } : null,
    fours,
    sixes,
    boundaries: fours + sixes,
  };
}
