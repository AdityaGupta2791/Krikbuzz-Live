import type { MatchState } from "./types.js";

export const PREDICTION_BUCKETS = ["0-5", "6-10", "11+"] as const;

export type PredictionBucket = (typeof PREDICTION_BUCKETS)[number];

export interface OverRef {
  innings: 1 | 2;
  over: number;
}

export interface CycleOverRef {
  cycle: number;
  innings: 1 | 2;
  over: number;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  predictions: number;
}

export interface PredictionRecord {
  id: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  points: number | null;
  createdAt: string;
}

export function bucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) {
    return "0-5";
  }
  if (runs <= 10) {
    return "6-10";
  }
  return "11+";
}

export function scorePrediction(predicted: PredictionBucket, actualRuns: number): 0 | 3 | 10 {
  const actual = bucketForRuns(actualRuns);
  const predictedIndex = PREDICTION_BUCKETS.indexOf(predicted);
  const actualIndex = PREDICTION_BUCKETS.indexOf(actual);
  const distance = Math.abs(predictedIndex - actualIndex);

  if (distance === 0) {
    return 10;
  }
  if (distance === 1) {
    return 3;
  }
  return 0;
}

export function adjacentBuckets(actualBucket: PredictionBucket): PredictionBucket[] {
  const index = PREDICTION_BUCKETS.indexOf(actualBucket);
  const adjacent: PredictionBucket[] = [];
  const prev = PREDICTION_BUCKETS[index - 1];
  const next = PREDICTION_BUCKETS[index + 1];
  if (prev) {
    adjacent.push(prev);
  }
  if (next) {
    adjacent.push(next);
  }
  return adjacent;
}

function compareOvers(a: OverRef, b: OverRef): number {
  if (a.innings !== b.innings) {
    return a.innings - b.innings;
  }
  return a.over - b.over;
}

export function isFinalOver(
  lastDelivery: OverRef | null,
  finalOver: OverRef,
  status: MatchState["status"],
): boolean {
  if (status === "completed") {
    return true;
  }
  return (
    lastDelivery !== null &&
    lastDelivery.innings === finalOver.innings &&
    lastDelivery.over === finalOver.over
  );
}

/**
 * Resolves the cycle for a prediction request, or returns null when the target over is locked.
 */
export function resolvePredictionCycle(params: {
  currentCycle: number;
  status: MatchState["status"];
  lastDelivery: OverRef | null;
  finalOver: OverRef;
  requested: OverRef;
}): number | null {
  const { currentCycle, status, lastDelivery, finalOver, requested } = params;

  if (
    isFinalOver(lastDelivery, finalOver, status) &&
    requested.innings === 1 &&
    requested.over === 1
  ) {
    return currentCycle + 1;
  }

  if (status === "completed") {
    return null;
  }

  if (status === "innings_break" && requested.innings === 1) {
    return null;
  }

  if (lastDelivery !== null && compareOvers(requested, lastDelivery) <= 0) {
    return null;
  }

  return currentCycle;
}

/**
 * Computes the next over a fan can predict right now (used by the Predict tab UI).
 */
export function getNextOpenOver(params: {
  currentCycle: number;
  status: MatchState["status"];
  lastDelivery: OverRef | null;
  finalOver: OverRef;
}): CycleOverRef {
  const { currentCycle, status, lastDelivery, finalOver } = params;

  if (isFinalOver(lastDelivery, finalOver, status)) {
    return { cycle: currentCycle + 1, innings: 1, over: 1 };
  }

  if (lastDelivery === null) {
    return { cycle: currentCycle, innings: 1, over: 1 };
  }

  if (status === "innings_break") {
    return { cycle: currentCycle, innings: 2, over: 1 };
  }

  if (lastDelivery.over >= 20) {
    return { cycle: currentCycle, innings: 2, over: 1 };
  }

  return {
    cycle: currentCycle,
    innings: lastDelivery.innings,
    over: lastDelivery.over + 1,
  };
}
