import type {
  BallMessage,
  BallWicket,
  BatterStats,
  BowlerStats,
  DeliveryOutcome,
  InningsState,
  MatchState,
  MatchTeams,
  Player,
  PlayerRef,
  Scorecard,
  ScorecardInnings,
  ScoreSnapshot,
  ScriptDelivery,
  Team,
} from "./types.js";

export const MAX_OVERS = 20;
export const BALLS_PER_OVER = 6;
export const MAX_LEGAL_BALLS = MAX_OVERS * BALLS_PER_OVER;
export const MAX_WICKETS = 10;

export function formatOvers(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / BALLS_PER_OVER);
  const ballsInOver = legalBalls % BALLS_PER_OVER;
  return `${completedOvers}.${ballsInOver}`;
}

export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return Number(((runs / legalBalls) * BALLS_PER_OVER).toFixed(2));
}

function toPlayerRef(player: Player): PlayerRef {
  return { id: player.id, name: player.name };
}

function findTeam(teams: MatchTeams, teamId: string): Team {
  if (teams.home.id === teamId) {
    return teams.home;
  }
  if (teams.away.id === teamId) {
    return teams.away;
  }
  throw new Error(`Unknown team id: ${teamId}`);
}

function findPlayer(team: Team, playerId: string): Player {
  const player = team.players.find((candidate) => candidate.id === playerId);
  if (!player) {
    throw new Error(`Unknown player id ${playerId} in team ${team.id}`);
  }
  return player;
}

function createBatterStats(player: Player): BatterStats {
  return {
    playerId: player.id,
    name: player.name,
    runs: 0,
    balls: 0,
    fours: 0,
    sixes: 0,
    out: false,
    dismissal: null,
  };
}

function createBowlerStats(player: Player): BowlerStats {
  return {
    playerId: player.id,
    name: player.name,
    legalBalls: 0,
    overs: "0.0",
    maidens: 0,
    runs: 0,
    wickets: 0,
    wides: 0,
    noBalls: 0,
    economy: 0,
  };
}

function formatDismissal(
  wicket: BallWicket,
  bowler: PlayerRef,
): string {
  switch (wicket.kind) {
    case "bowled":
      return `b ${bowler.name}`;
    case "lbw":
      return `lbw b ${bowler.name}`;
    case "caught":
      return wicket.fielder
        ? `c ${wicket.fielder.name} b ${bowler.name}`
        : `c & b ${bowler.name}`;
    case "stumped":
      return wicket.fielder
        ? `st ${wicket.fielder.name} b ${bowler.name}`
        : `st b ${bowler.name}`;
    case "run_out":
      return wicket.fielder ? `run out (${wicket.fielder.name})` : "run out";
  }
}

export function createInitialInningsState(
  battingTeam: Team,
  bowlingTeam: Team,
  innings: 1 | 2,
  target: number | null,
): InningsState {
  const openerOne = battingTeam.players[0];
  const openerTwo = battingTeam.players[1];
  const openingBowler =
    bowlingTeam.players.find((player) => player.role === "bowler") ??
    bowlingTeam.players[bowlingTeam.players.length - 1];

  if (!openerOne || !openerTwo || !openingBowler) {
    throw new Error("Teams must have at least two batters and one bowler");
  }

  return {
    innings,
    battingTeamId: battingTeam.id,
    bowlingTeamId: bowlingTeam.id,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    target,
    strikerId: openerOne.id,
    nonStrikerId: openerTwo.id,
    bowlerId: openingBowler.id,
    nextBatterIndex: 2,
    freeHit: false,
    currentOverBowlerRuns: 0,
    completed: false,
    extras: {
      wides: 0,
      noBalls: 0,
      byes: 0,
      legByes: 0,
      total: 0,
    },
    batters: {
      [openerOne.id]: createBatterStats(openerOne),
      [openerTwo.id]: createBatterStats(openerTwo),
    },
    batterOrder: [openerOne.id, openerTwo.id],
    bowlers: {
      [openingBowler.id]: createBowlerStats(openingBowler),
    },
    bowlerOrder: [openingBowler.id],
    fallOfWickets: [],
  };
}

export function createInitialMatchState(teams: MatchTeams): MatchState {
  return {
    status: "live",
    innings: 1,
    result: null,
    inningsList: [createInitialInningsState(teams.home, teams.away, 1, null)],
  };
}

export function startSecondInnings(state: MatchState, teams: MatchTeams): MatchState {
  const firstInnings = state.inningsList[0];
  if (!firstInnings) {
    throw new Error("Cannot start second innings without first innings state");
  }

  const target = firstInnings.runs + 1;
  const secondInnings = createInitialInningsState(teams.away, teams.home, 2, target);
  return {
    status: "live",
    innings: 2,
    result: null,
    inningsList: [firstInnings, secondInnings],
  };
}

export function getActiveInnings(state: MatchState): InningsState {
  const innings = state.inningsList[state.innings - 1];
  if (!innings) {
    throw new Error(`Missing innings ${state.innings} in match state`);
  }
  return innings;
}

export function buildScoreSnapshot(innings: InningsState): ScoreSnapshot {
  return {
    runs: innings.runs,
    wickets: innings.wickets,
    overs: formatOvers(innings.legalBalls),
    legalBalls: innings.legalBalls,
    runRate: computeRunRate(innings.runs, innings.legalBalls),
    target: innings.target,
  };
}

export function buildScoreSummary(state: MatchState): ScoreSnapshot {
  return buildScoreSnapshot(getActiveInnings(state));
}

function buildResultText(
  firstInnings: InningsState,
  secondInnings: InningsState,
  teams: MatchTeams,
): string {
  const firstTeam = findTeam(teams, firstInnings.battingTeamId);
  const secondTeam = findTeam(teams, secondInnings.battingTeamId);

  if (secondInnings.target !== null && secondInnings.runs >= secondInnings.target) {
    const wicketsRemaining = MAX_WICKETS - secondInnings.wickets;
    return `${secondTeam.name} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? "" : "s"}`;
  }
  if (firstInnings.runs > secondInnings.runs) {
    const margin = firstInnings.runs - secondInnings.runs;
    return `${firstTeam.name} won by ${margin} run${margin === 1 ? "" : "s"}`;
  }
  return "Match tied";
}

export function applyDelivery(
  currentState: MatchState,
  teams: MatchTeams,
  delivery: ScriptDelivery,
): { nextState: MatchState; outcome: DeliveryOutcome } {
  const state =
    currentState.status === "innings_break"
      ? startSecondInnings(currentState, teams)
      : currentState;

  if (state.status === "completed") {
    throw new Error("Cannot apply delivery to a completed match");
  }

  const innings = getActiveInnings(state);
  const battingTeam = findTeam(teams, innings.battingTeamId);
  const bowlingTeam = findTeam(teams, innings.bowlingTeamId);

  const over = Math.floor(innings.legalBalls / BALLS_PER_OVER) + 1;
  const ball = (innings.legalBalls % BALLS_PER_OVER) + 1;
  const bowlerId =
    innings.legalBalls % BALLS_PER_OVER === 0 && delivery.bowlerId
      ? delivery.bowlerId
      : innings.bowlerId;

  const strikerPlayer = findPlayer(battingTeam, innings.strikerId);
  const nonStrikerPlayer = findPlayer(battingTeam, innings.nonStrikerId);
  const bowlerPlayer = findPlayer(bowlingTeam, bowlerId);

  const extraType = delivery.extraType;
  const isWide = extraType === "wide";
  const isNoBall = extraType === "noball";
  const isBye = extraType === "bye";
  const isLegBye = extraType === "legbye";
  const legal = !isWide && !isNoBall;

  const runsOffBat = isWide || isBye || isLegBye ? 0 : delivery.runsOffBat;
  const extraRuns = isWide
    ? Math.max(1, delivery.extraRuns)
    : isNoBall
      ? 1
      : isBye || isLegBye
        ? Math.max(1, delivery.extraRuns)
        : 0;
  const totalRuns = runsOffBat + extraRuns;
  const isFreeHitDelivery = innings.freeHit;

  const existingBatter = innings.batters[strikerPlayer.id] ?? createBatterStats(strikerPlayer);
  const existingBowler = innings.bowlers[bowlerPlayer.id] ?? createBowlerStats(bowlerPlayer);

  const bowlerRunsConceded = isBye || isLegBye ? 0 : runsOffBat + (isWide ? extraRuns : isNoBall ? 1 : 0);
  const nextLegalBalls = legal ? innings.legalBalls + 1 : innings.legalBalls;
  const nextRuns = innings.runs + totalRuns;
  const overEnded = legal && nextLegalBalls % BALLS_PER_OVER === 0;
  const currentOverBowlerRuns = innings.currentOverBowlerRuns + bowlerRunsConceded;

  const nextBatter: BatterStats = {
    ...existingBatter,
    runs: existingBatter.runs + runsOffBat,
    balls: isWide ? existingBatter.balls : existingBatter.balls + 1,
    fours: existingBatter.fours + (runsOffBat === 4 ? 1 : 0),
    sixes: existingBatter.sixes + (runsOffBat === 6 ? 1 : 0),
  };

  let ballWicket: BallWicket | null = null;
  if (delivery.wicket) {
    const allowedOnFreeHitOrNoBall = delivery.wicket.kind === "run_out";
    if ((!isFreeHitDelivery && !isNoBall) || allowedOnFreeHitOrNoBall) {
      const fielderPlayer = delivery.wicket.fielderId
        ? findPlayer(bowlingTeam, delivery.wicket.fielderId)
        : undefined;
      ballWicket = {
        kind: delivery.wicket.kind,
        batter: toPlayerRef(strikerPlayer),
        bowlerCredited: delivery.wicket.kind !== "run_out",
        ...(fielderPlayer ? { fielder: toPlayerRef(fielderPlayer) } : {}),
      };
    }
  }

  const nextWickets = ballWicket ? innings.wickets + 1 : innings.wickets;
  const targetPassed = innings.target !== null && nextRuns >= innings.target;
  const inningsEnded = nextLegalBalls >= MAX_LEGAL_BALLS || nextWickets >= MAX_WICKETS || targetPassed;

  const nextBowlerLegalBalls = legal ? existingBowler.legalBalls + 1 : existingBowler.legalBalls;
  const nextBowlerRuns = existingBowler.runs + bowlerRunsConceded;
  const nextBowlerMaidens =
    overEnded && currentOverBowlerRuns === 0 ? existingBowler.maidens + 1 : existingBowler.maidens;

  const nextBowler: BowlerStats = {
    ...existingBowler,
    legalBalls: nextBowlerLegalBalls,
    overs: formatOvers(nextBowlerLegalBalls),
    maidens: nextBowlerMaidens,
    runs: nextBowlerRuns,
    wickets:
      ballWicket?.bowlerCredited ? existingBowler.wickets + 1 : existingBowler.wickets,
    wides: existingBowler.wides + (isWide ? extraRuns : 0),
    noBalls: existingBowler.noBalls + (isNoBall ? 1 : 0),
    economy: computeRunRate(nextBowlerRuns, nextBowlerLegalBalls),
  };

  const nextBatters: Record<string, BatterStats> = {
    ...innings.batters,
    [strikerPlayer.id]: ballWicket
      ? {
          ...nextBatter,
          out: true,
          dismissal: formatDismissal(ballWicket, toPlayerRef(bowlerPlayer)),
        }
      : nextBatter,
  };
  const nextBatterOrder = innings.batterOrder.includes(strikerPlayer.id)
    ? [...innings.batterOrder]
    : [...innings.batterOrder, strikerPlayer.id];

  const nextBowlers: Record<string, BowlerStats> = {
    ...innings.bowlers,
    [bowlerPlayer.id]: nextBowler,
  };
  const nextBowlerOrder = innings.bowlerOrder.includes(bowlerPlayer.id)
    ? [...innings.bowlerOrder]
    : [...innings.bowlerOrder, bowlerPlayer.id];

  let nextStrikerId = innings.strikerId;
  let nextNonStrikerId = innings.nonStrikerId;
  let nextBatterIndex = innings.nextBatterIndex;
  const nextFallOfWickets = [...innings.fallOfWickets];

  if (ballWicket) {
    nextFallOfWickets.push({
      wicket: nextWickets,
      runs: nextRuns,
      overs: formatOvers(nextLegalBalls),
      batter: toPlayerRef(strikerPlayer),
    });

    if (nextWickets < MAX_WICKETS) {
      const incomingBatter = battingTeam.players[nextBatterIndex];
      if (!incomingBatter) {
        throw new Error(`No incoming batter at index ${nextBatterIndex} for ${battingTeam.name}`);
      }
      nextBatters[incomingBatter.id] = createBatterStats(incomingBatter);
      nextBatterOrder.push(incomingBatter.id);
      nextStrikerId = incomingBatter.id;
      nextBatterIndex += 1;
    }
  }

  // Runs actually run between the wickets determine mid-over strike rotation.
  const runsRun = isWide ? extraRuns - 1 : isNoBall ? runsOffBat : isBye || isLegBye ? extraRuns : runsOffBat;
  if (!inningsEnded) {
    if (runsRun % 2 === 1) {
      [nextStrikerId, nextNonStrikerId] = [nextNonStrikerId, nextStrikerId];
    }
    if (overEnded) {
      [nextStrikerId, nextNonStrikerId] = [nextNonStrikerId, nextStrikerId];
    }
  }

  const nextFreeHit = isNoBall ? true : legal ? false : innings.freeHit;

  const nextExtras = {
    wides: innings.extras.wides + (isWide ? extraRuns : 0),
    noBalls: innings.extras.noBalls + (isNoBall ? extraRuns : 0),
    byes: innings.extras.byes + (isBye ? extraRuns : 0),
    legByes: innings.extras.legByes + (isLegBye ? extraRuns : 0),
    total: innings.extras.total + extraRuns,
  };

  const nextInnings: InningsState = {
    ...innings,
    runs: nextRuns,
    wickets: nextWickets,
    legalBalls: nextLegalBalls,
    strikerId: nextStrikerId,
    nonStrikerId: nextNonStrikerId,
    bowlerId: bowlerPlayer.id,
    nextBatterIndex,
    freeHit: nextFreeHit,
    currentOverBowlerRuns: overEnded ? 0 : currentOverBowlerRuns,
    completed: inningsEnded,
    extras: nextExtras,
    batters: nextBatters,
    batterOrder: nextBatterOrder,
    bowlers: nextBowlers,
    bowlerOrder: nextBowlerOrder,
    fallOfWickets: nextFallOfWickets,
  };

  const nextInningsList = [...state.inningsList];
  nextInningsList[state.innings - 1] = nextInnings;

  const matchEnded = inningsEnded && state.innings === 2;
  const status = matchEnded
    ? "completed"
    : inningsEnded
      ? "innings_break"
      : "live";

  let result: string | null = null;
  if (matchEnded) {
    const firstInnings = nextInningsList[0];
    if (firstInnings) {
      result = buildResultText(firstInnings, nextInnings, teams);
    }
  }

  const nextState: MatchState = {
    status,
    innings: state.innings,
    result,
    inningsList: nextInningsList,
  };

  const score = buildScoreSnapshot(nextInnings);

  const outcome: DeliveryOutcome = {
    innings: state.innings,
    over,
    ball,
    legal,
    batter: toPlayerRef(strikerPlayer),
    nonStriker: toPlayerRef(nonStrikerPlayer),
    bowler: toPlayerRef(bowlerPlayer),
    runsOffBat,
    extraType,
    extraRuns,
    totalRuns,
    freeHit: isFreeHitDelivery,
    wicket: ballWicket,
    score,
    overEnded,
    inningsEnded,
    matchEnded,
  };

  return { nextState, outcome };
}

export function buildScorecard(state: MatchState, teams: MatchTeams): Scorecard {
  const innings: ScorecardInnings[] = state.inningsList.map((entry) => {
    const battingTeam = findTeam(teams, entry.battingTeamId);
    const bowlingTeam = findTeam(teams, entry.bowlingTeamId);

    return {
      innings: entry.innings,
      battingTeam: {
        id: battingTeam.id,
        name: battingTeam.name,
        shortName: battingTeam.shortName,
      },
      bowlingTeam: {
        id: bowlingTeam.id,
        name: bowlingTeam.name,
        shortName: bowlingTeam.shortName,
      },
      total: buildScoreSnapshot(entry),
      extras: entry.extras,
      batting: entry.batterOrder
        .map((id) => entry.batters[id])
        .filter((item): item is BatterStats => item !== undefined),
      bowling: entry.bowlerOrder
        .map((id) => entry.bowlers[id])
        .filter((item): item is BowlerStats => item !== undefined),
      fallOfWickets: entry.fallOfWickets,
      strikerId: entry.completed ? null : entry.strikerId,
      nonStrikerId: entry.completed ? null : entry.nonStrikerId,
      bowlerId: entry.completed ? null : entry.bowlerId,
    };
  });

  return {
    innings,
    result: state.result,
  };
}

export function summarizeBalls(balls: Pick<BallMessage, "legal" | "totalRuns" | "wicket">[]): {
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
} {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;

  for (const ball of balls) {
    runs += ball.totalRuns;
    if (ball.wicket) {
      wickets += 1;
    }
    if (ball.legal) {
      legalBalls += 1;
    }
  }

  return {
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: computeRunRate(runs, legalBalls),
  };
}
