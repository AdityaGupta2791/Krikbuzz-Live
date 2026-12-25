import {
  applyDelivery,
  BALLS_PER_OVER,
  createInitialMatchState,
  getActiveInnings,
  MAX_LEGAL_BALLS,
} from "../cricket/rules.js";
import type {
  DeliveryWicket,
  MatchTeams,
  ScriptDelivery,
  Team,
} from "../cricket/types.js";

export const DEMO_MATCH_ID = "demo";
export const DEMO_MATCH_TITLE = "Deccan Strikers vs Coastal Kings";
export const DEFAULT_SCRIPT_SEED = 20261224;

export const DEMO_TEAMS: MatchTeams = {
  home: {
    id: "deccan-strikers",
    name: "Deccan Strikers",
    shortName: "DS",
    players: [
      { id: "s1", name: "A. Reddy", role: "batter" },
      { id: "s2", name: "M. Kulkarni", role: "keeper" },
      { id: "s3", name: "K. Nair", role: "batter" },
      { id: "s4", name: "R. Varma", role: "batter" },
      { id: "s5", name: "S. Iyer", role: "allrounder" },
      { id: "s6", name: "T. Deshmukh", role: "allrounder" },
      { id: "s7", name: "V. Menon", role: "bowler" },
      { id: "s8", name: "P. Chawla", role: "bowler" },
      { id: "s9", name: "H. Gill", role: "bowler" },
      { id: "s10", name: "N. Sheikh", role: "bowler" },
      { id: "s11", name: "R. Gowda", role: "bowler" },
    ],
  },
  away: {
    id: "coastal-kings",
    name: "Coastal Kings",
    shortName: "CK",
    players: [
      { id: "k1", name: "S. Prabhu", role: "batter" },
      { id: "k2", name: "R. Fernandez", role: "keeper" },
      { id: "k3", name: "A. Mathew", role: "batter" },
      { id: "k4", name: "D. Shetty", role: "batter" },
      { id: "k5", name: "K. Banerjee", role: "allrounder" },
      { id: "k6", name: "Y. Patil", role: "allrounder" },
      { id: "k7", name: "J. Miranda", role: "bowler" },
      { id: "k8", name: "D. Rao", role: "bowler" },
      { id: "k9", name: "L. Sundaram", role: "bowler" },
      { id: "k10", name: "M. Farooq", role: "bowler" },
      { id: "k11", name: "B. Krishnan", role: "bowler" },
    ],
  },
};

function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function getBowlerPool(team: Team): string[] {
  return team.players
    .filter((player) => player.role === "bowler" || player.role === "allrounder")
    .map((player) => player.id);
}

function getFielders(team: Team, bowlerId: string): string[] {
  return team.players.filter((player) => player.id !== bowlerId).map((player) => player.id);
}

function getKeeperId(team: Team): string | undefined {
  return team.players.find((player) => player.role === "keeper")?.id;
}

function chooseBowler(
  team: Team,
  overIndex: number,
  previousBowlerId: string | null,
  oversBowled: Map<string, number>,
): string {
  const pool = getBowlerPool(team);
  const eligible = pool.filter(
    (id) => id !== previousBowlerId && (oversBowled.get(id) ?? 0) < 4,
  );
  const candidates = eligible.length > 0 ? eligible : pool;
  const bowlerId = candidates[overIndex % candidates.length];
  if (!bowlerId) {
    throw new Error(`No bowler available for team ${team.name}`);
  }
  return bowlerId;
}

function sampleDelivery(
  random: () => number,
  bowlingTeam: Team,
  bowlerId: string,
  freeHit: boolean,
  phase: "powerplay" | "middle" | "death",
): ScriptDelivery {
  const roll = random();
  const fielders = getFielders(bowlingTeam, bowlerId);
  const randomFielder = () => fielders[Math.floor(random() * fielders.length)];
  const keeperId = getKeeperId(bowlingTeam);

  // Extras: wides, no-balls, byes, leg-byes (~6% total).
  if (roll < 0.025) {
    const extraRuns = random() < 0.15 ? 2 : 1;
    return { runsOffBat: 0, extraType: "wide", extraRuns, wicket: null, bowlerId };
  }
  if (roll < 0.037) {
    const batRoll = random();
    const runsOffBat = batRoll < 0.45 ? 0 : batRoll < 0.72 ? 1 : batRoll < 0.9 ? 4 : 6;
    return { runsOffBat, extraType: "noball", extraRuns: 1, wicket: null, bowlerId };
  }
  if (roll < 0.048) {
    return {
      runsOffBat: 0,
      extraType: "legbye",
      extraRuns: random() < 0.2 ? 2 : 1,
      wicket: null,
      bowlerId,
    };
  }
  if (roll < 0.056) {
    return {
      runsOffBat: 0,
      extraType: "bye",
      extraRuns: random() < 0.25 ? 2 : 1,
      wicket: null,
      bowlerId,
    };
  }

  // Wickets (~4–5.5% depending on phase). On a free hit only run out counts.
  const wicketThreshold =
    phase === "death" ? 0.112 : phase === "powerplay" ? 0.098 : 0.094;
  if (roll < wicketThreshold) {
    const wicketRoll = random();
    let wicket: DeliveryWicket;
    if (freeHit) {
      const fielderId = randomFielder();
      wicket = fielderId ? { kind: "run_out", fielderId } : { kind: "run_out" };
    } else if (wicketRoll < 0.48) {
      const fielderId = randomFielder();
      wicket = fielderId ? { kind: "caught", fielderId } : { kind: "caught" };
    } else if (wicketRoll < 0.72) {
      wicket = { kind: "bowled" };
    } else if (wicketRoll < 0.85) {
      wicket = { kind: "lbw" };
    } else if (wicketRoll < 0.94) {
      const fielderId = randomFielder();
      wicket = fielderId ? { kind: "run_out", fielderId } : { kind: "run_out" };
    } else {
      wicket = keeperId ? { kind: "stumped", fielderId: keeperId } : { kind: "stumped" };
    }
    return { runsOffBat: 0, extraType: null, extraRuns: 0, wicket, bowlerId };
  }

  // Normal scoring shot distributions tuned by T20 phase.
  const r = random();
  let runsOffBat: number;
  if (phase === "powerplay") {
    runsOffBat =
      r < 0.34 ? 0 : r < 0.66 ? 1 : r < 0.76 ? 2 : r < 0.775 ? 3 : r < 0.93 ? 4 : 6;
  } else if (phase === "death") {
    runsOffBat =
      r < 0.24 ? 0 : r < 0.54 ? 1 : r < 0.67 ? 2 : r < 0.685 ? 3 : r < 0.86 ? 4 : 6;
  } else {
    runsOffBat =
      r < 0.31 ? 0 : r < 0.69 ? 1 : r < 0.81 ? 2 : r < 0.825 ? 3 : r < 0.935 ? 4 : 6;
  }

  return { runsOffBat, extraType: null, extraRuns: 0, wicket: null, bowlerId };
}

export interface GeneratedScript {
  seed: number;
  teams: MatchTeams;
  deliveries: ScriptDelivery[];
  finalOver: { innings: 1 | 2; over: number };
}

export function generateDemoScript(
  seed = DEFAULT_SCRIPT_SEED,
  teams: MatchTeams = DEMO_TEAMS,
): GeneratedScript {
  const random = createPrng(seed);
  const deliveries: ScriptDelivery[] = [];
  let state = createInitialMatchState(teams);
  let lastInnings: 1 | 2 = 1;
  let lastBowlerId: string | null = null;
  let oversBowled = new Map<string, number>();
  let finalOver: { innings: 1 | 2; over: number } = { innings: 1, over: 1 };

  const maxIterations = MAX_LEGAL_BALLS * 3;
  for (let step = 0; step < maxIterations && state.status !== "completed"; step += 1) {
    const startingSecondInnings = state.status === "innings_break";
    const previewInnings = startingSecondInnings ? 2 : state.innings;
    if (previewInnings !== lastInnings) {
      lastInnings = previewInnings;
      lastBowlerId = null;
      oversBowled = new Map<string, number>();
    }

    const activeInnings = startingSecondInnings ? null : getActiveInnings(state);
    const legalBalls = activeInnings?.legalBalls ?? 0;
    const freeHit = activeInnings?.freeHit ?? false;
    const overIndex = Math.floor(legalBalls / BALLS_PER_OVER);
    const bowlingTeam = previewInnings === 1 ? teams.away : teams.home;

    let bowlerId = activeInnings?.bowlerId;
    if (!bowlerId || legalBalls % BALLS_PER_OVER === 0) {
      bowlerId = chooseBowler(bowlingTeam, overIndex, lastBowlerId, oversBowled);
    }

    const phase =
      overIndex < 6 ? "powerplay" : overIndex < 15 ? "middle" : "death";
    const delivery = sampleDelivery(random, bowlingTeam, bowlerId, freeHit, phase);
    const { nextState, outcome } = applyDelivery(state, teams, delivery);

    deliveries.push(delivery);
    state = nextState;
    finalOver = { innings: outcome.innings, over: outcome.over };

    if (outcome.overEnded) {
      lastBowlerId = bowlerId;
      oversBowled.set(bowlerId, (oversBowled.get(bowlerId) ?? 0) + 1);
    }
  }

  return {
    seed,
    teams,
    deliveries,
    finalOver,
  };
}
