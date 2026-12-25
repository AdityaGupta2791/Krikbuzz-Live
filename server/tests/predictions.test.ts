import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { MatchController } from "../src/controllers/matchController.js";
import { PredictionController } from "../src/controllers/predictionController.js";
import {
  adjacentBuckets,
  bucketForRuns,
  getNextOpenOver,
  resolvePredictionCycle,
  scorePrediction,
  type LeaderboardEntry,
  type PredictionRecord,
} from "../src/cricket/predictions.js";
import type { BallMessage } from "../src/cricket/types.js";
import { AppError } from "../src/errors/appError.js";
import { InMemoryEventBus } from "../src/realtime/eventBus.js";
import {
  type MatchRepository,
  type MatchRow,
  type MatchSeed,
  type MatchSummary,
  type NextBallUpdate,
  type RecordBallResult,
  toMatchSummary,
} from "../src/repositories/matchRepository.js";
import type {
  MatchLockSnapshot,
  PredictionRepository,
  SubmitPredictionInput,
} from "../src/repositories/predictionRepository.js";
import { BallService } from "../src/services/ballService.js";
import { PredictionService } from "../src/services/predictionService.js";
import {
  DEMO_MATCH_ID,
  generateDemoScript,
} from "../src/simulator/scriptGenerator.js";

const jwtSecret = "module-five-test-secret-with-at-least-thirty-two-characters";

function tokenFor(userId: string, role: "fan" | "admin" = "fan"): string {
  return jwt.sign({ sub: userId, role }, jwtSecret, {
    algorithm: "HS256",
    expiresIn: "1h",
  });
}

class MemoryPredictionStore implements MatchRepository, PredictionRepository {
  readonly matches = new Map<string, MatchRow>();
  readonly ballsByMatch = new Map<string, BallMessage[]>();
  readonly predictions: Array<PredictionRecord & { userId: string }> = [];
  readonly userNames = new Map<string, string>();

  async ensureMatch(seed: MatchSeed): Promise<void> {
    if (this.matches.has(seed.id)) {
      return;
    }
    this.matches.set(seed.id, {
      id: seed.id,
      title: seed.title,
      teams: structuredClone(seed.teams),
      lastSeq: 0,
      cycle: 1,
      scriptPos: 0,
      state: structuredClone(seed.state),
    });
    this.ballsByMatch.set(seed.id, []);
  }

  async listMatches(): Promise<MatchSummary[]> {
    return [...this.matches.values()].map(toMatchSummary);
  }

  async findById(matchId: string): Promise<MatchRow | null> {
    const row = this.matches.get(matchId);
    return row ? structuredClone(row) : null;
  }

  async getBallsSince(matchId: string, sinceSeq: number): Promise<BallMessage[]> {
    return (this.ballsByMatch.get(matchId) ?? [])
      .filter((ball) => ball.seq > sinceSeq)
      .map((ball) => structuredClone(ball));
  }

  async getBallsForCycle(matchId: string, cycle: number): Promise<BallMessage[]> {
    return (this.ballsByMatch.get(matchId) ?? [])
      .filter((ball) => ball.cycle === cycle)
      .map((ball) => structuredClone(ball));
  }

  async getRecentBalls(matchId: string, limit: number): Promise<BallMessage[]> {
    return (this.ballsByMatch.get(matchId) ?? [])
      .slice(-limit)
      .map((ball) => structuredClone(ball));
  }

  async recordNextBall(
    matchId: string,
    buildNext: (row: MatchRow) => NextBallUpdate,
  ): Promise<RecordBallResult> {
    const row = this.matches.get(matchId);
    if (!row) {
      throw new AppError(404, "MATCH_NOT_FOUND", `Match "${matchId}" was not found`);
    }

    const update = buildNext(structuredClone(row));
    const storedBall = structuredClone(update.ball);
    const list = this.ballsByMatch.get(matchId) ?? [];
    list.push(storedBall);
    this.ballsByMatch.set(matchId, list);
    this.matches.set(matchId, {
      ...row,
      lastSeq: storedBall.seq,
      cycle: update.cycle,
      scriptPos: update.scriptPos,
      state: structuredClone(update.state),
    });

    let leaderboard: LeaderboardEntry[] | null = null;
    if (update.scoreOver) {
      const overRuns = list
        .filter(
          (ball) =>
            ball.cycle === storedBall.cycle &&
            ball.innings === storedBall.innings &&
            ball.over === storedBall.over,
        )
        .reduce((sum, ball) => sum + ball.totalRuns, 0);

      let scoredCount = 0;
      for (const prediction of this.predictions) {
        if (
          prediction.matchId === matchId &&
          prediction.cycle === storedBall.cycle &&
          prediction.innings === storedBall.innings &&
          prediction.over === storedBall.over &&
          prediction.points === null
        ) {
          prediction.points = scorePrediction(prediction.bucket, overRuns);
          scoredCount += 1;
        }
      }
      if (scoredCount > 0) {
        leaderboard = await this.getLeaderboard(matchId);
      }
    }

    return { ball: storedBall, leaderboard };
  }

  async deleteBallsOlderThanHours(): Promise<number> {
    return 0;
  }

  async submitPrediction(
    input: SubmitPredictionInput,
    resolveCycle: (snapshot: MatchLockSnapshot) => number | null,
  ): Promise<PredictionRecord> {
    const snapshot = this.getSnapshot(input.matchId);
    const targetCycle = resolveCycle(snapshot);
    if (targetCycle === null) {
      throw new AppError(
        409,
        "OVER_LOCKED",
        "Predictions are locked once an over has started",
      );
    }

    const duplicate = this.predictions.find(
      (entry) =>
        entry.userId === input.userId &&
        entry.matchId === input.matchId &&
        entry.cycle === targetCycle &&
        entry.innings === input.innings &&
        entry.over === input.over,
    );
    if (duplicate) {
      throw new AppError(409, "ALREADY_PREDICTED", "You have already predicted this over");
    }

    const record: PredictionRecord & { userId: string } = {
      id: randomUUID(),
      userId: input.userId,
      matchId: input.matchId,
      cycle: targetCycle,
      innings: input.innings,
      over: input.over,
      bucket: input.bucket,
      points: null,
      createdAt: new Date().toISOString(),
    };
    this.predictions.push(record);
    return {
      id: record.id,
      matchId: record.matchId,
      cycle: record.cycle,
      innings: record.innings,
      over: record.over,
      bucket: record.bucket,
      points: record.points,
      createdAt: record.createdAt,
    };
  }

  async getUserPredictions(matchId: string, userId: string) {
    const snapshot = this.getSnapshot(matchId);
    const mine = this.predictions
      .filter((entry) => entry.matchId === matchId && entry.userId === userId)
      .sort((a, b) => b.cycle - a.cycle || b.innings - a.innings || b.over - a.over)
      .map((entry) => ({
        id: entry.id,
        matchId: entry.matchId,
        cycle: entry.cycle,
        innings: entry.innings,
        over: entry.over,
        bucket: entry.bucket,
        points: entry.points,
        createdAt: entry.createdAt,
      }));
    return { snapshot, predictions: mine };
  }

  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
    this.getSnapshot(matchId);
    const totals = new Map<string, { name: string; points: number; predictions: number; exact: number }>();
    for (const entry of this.predictions) {
      if (entry.matchId !== matchId || entry.points === null) {
        continue;
      }
      const existing = totals.get(entry.userId) ?? {
        name: this.userNames.get(entry.userId) ?? entry.userId,
        points: 0,
        predictions: 0,
        exact: 0,
      };
      existing.points += entry.points;
      existing.predictions += 1;
      if (entry.points === 10) {
        existing.exact += 1;
      }
      totals.set(entry.userId, existing);
    }

    return [...totals.entries()]
      .sort(
        (a, b) =>
          b[1].points - a[1].points ||
          b[1].exact - a[1].exact ||
          a[1].name.localeCompare(b[1].name),
      )
      .slice(0, 50)
      .map(([userId, data], index) => ({
        rank: index + 1,
        userId,
        name: data.name,
        points: data.points,
        predictions: data.predictions,
      }));
  }

  private getSnapshot(matchId: string): MatchLockSnapshot {
    const row = this.matches.get(matchId);
    if (!row) {
      throw new AppError(404, "MATCH_NOT_FOUND", `Match "${matchId}" was not found`);
    }
    const lastBall = [...(this.ballsByMatch.get(matchId) ?? [])]
      .reverse()
      .find((ball) => ball.cycle === row.cycle);

    return {
      id: row.id,
      cycle: row.cycle,
      status: row.state.status,
      lastDelivery: lastBall ? { innings: lastBall.innings, over: lastBall.over } : null,
    };
  }
}

describe("prediction rules (pure)", () => {
  it("maps run totals to buckets and scores exact 10, adjacent 3, and far 0", () => {
    expect(bucketForRuns(0)).toBe("0-5");
    expect(bucketForRuns(5)).toBe("0-5");
    expect(bucketForRuns(6)).toBe("6-10");
    expect(bucketForRuns(10)).toBe("6-10");
    expect(bucketForRuns(11)).toBe("11+");
    expect(bucketForRuns(24)).toBe("11+");

    expect(adjacentBuckets("0-5")).toEqual(["6-10"]);
    expect(adjacentBuckets("6-10")).toEqual(["0-5", "11+"]);
    expect(adjacentBuckets("11+")).toEqual(["6-10"]);

    expect(scorePrediction("0-5", 4)).toBe(10);
    expect(scorePrediction("0-5", 6)).toBe(3);
    expect(scorePrediction("0-5", 11)).toBe(0);

    expect(scorePrediction("6-10", 5)).toBe(3);
    expect(scorePrediction("6-10", 8)).toBe(10);
    expect(scorePrediction("6-10", 12)).toBe(3);

    expect(scorePrediction("11+", 15)).toBe(10);
    expect(scorePrediction("11+", 10)).toBe(3);
    expect(scorePrediction("11+", 2)).toBe(0);
  });

  it("resolves lock rules and targets next cycle during the script's final over", () => {
    const finalOver = { innings: 2 as const, over: 19 };

    expect(
      resolvePredictionCycle({
        currentCycle: 1,
        status: "live",
        lastDelivery: null,
        finalOver,
        requested: { innings: 1, over: 1 },
      }),
    ).toBe(1);

    expect(
      resolvePredictionCycle({
        currentCycle: 1,
        status: "live",
        lastDelivery: { innings: 1, over: 3 },
        finalOver,
        requested: { innings: 1, over: 3 },
      }),
    ).toBeNull();

    expect(
      resolvePredictionCycle({
        currentCycle: 1,
        status: "live",
        lastDelivery: { innings: 1, over: 3 },
        finalOver,
        requested: { innings: 1, over: 4 },
      }),
    ).toBe(1);

    expect(
      resolvePredictionCycle({
        currentCycle: 1,
        status: "innings_break",
        lastDelivery: { innings: 1, over: 17 },
        finalOver,
        requested: { innings: 1, over: 18 },
      }),
    ).toBeNull();

    expect(
      resolvePredictionCycle({
        currentCycle: 1,
        status: "live",
        lastDelivery: finalOver,
        finalOver,
        requested: { innings: 1, over: 1 },
      }),
    ).toBe(2);

    expect(
      getNextOpenOver({
        currentCycle: 1,
        status: "live",
        lastDelivery: finalOver,
        finalOver,
      }),
    ).toEqual({ cycle: 2, innings: 1, over: 1 });

    expect(
      getNextOpenOver({
        currentCycle: 1,
        status: "innings_break",
        lastDelivery: { innings: 1, over: 18 },
        finalOver,
      }),
    ).toEqual({ cycle: 1, innings: 2, over: 1 });
  });
});

describe("predictions and leaderboard API contract", () => {
  async function createContext() {
    const store = new MemoryPredictionStore();
    const eventBus = new InMemoryEventBus();
    const script = generateDemoScript();
    const ballService = new BallService(store, eventBus, script);
    await ballService.ensureDemoMatch();
    const predictionService = new PredictionService(store, script.finalOver);
    const app = createApp({
      matchController: new MatchController(ballService),
      predictionController: new PredictionController(predictionService),
      jwtSecret,
    });
    return { app, store, eventBus, ballService, script };
  }

  it("enforces auth, validates input, and rejects duplicates and started overs with 409", async () => {
    const { app, ballService, store } = await createContext();
    const userId = randomUUID();
    store.userNames.set(userId, "Aarav");
    const token = tokenFor(userId);

    await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .send({ innings: 1, over: 1, bucket: "6-10" })
      .expect(401);

    await request(app).get(`/api/matches/${DEMO_MATCH_ID}/predictions/me`).expect(401);

    await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set("Authorization", `Bearer ${token}`)
      .send({ innings: 1, over: 1, bucket: "99+" })
      .expect(400);

    const created = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set("Authorization", `Bearer ${token}`)
      .send({ innings: 1, over: 1, bucket: "6-10" });
    expect(created.status).toBe(201);
    expect(created.body.prediction).toMatchObject({
      matchId: DEMO_MATCH_ID,
      cycle: 1,
      innings: 1,
      over: 1,
      bucket: "6-10",
      points: null,
    });

    const duplicate = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set("Authorization", `Bearer ${token}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe("ALREADY_PREDICTED");

    // First delivery starts over 1 and locks predictions for it.
    await ballService.recordNext(DEMO_MATCH_ID);
    const otherToken = tokenFor(randomUUID());
    const locked = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set("Authorization", `Bearer ${otherToken}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });
    expect(locked.status).toBe(409);
    expect(locked.body.error.code).toBe("OVER_LOCKED");

    const mine = await request(app)
      .get(`/api/matches/${DEMO_MATCH_ID}/predictions/me`)
      .set("Authorization", `Bearer ${token}`);
    expect(mine.status).toBe(200);
    expect(mine.body.nextOver).toEqual({ cycle: 1, innings: 1, over: 2 });
    expect(mine.body.predictions).toHaveLength(1);
  });

  it("scores over once when over ends, publishes leaderboard without seq, and targets next cycle in final over", async () => {
    const { app, ballService, eventBus, store, script } = await createContext();
    const userExact = randomUUID();
    const userAdj = randomUUID();
    const userFar = randomUUID();
    store.userNames.set(userExact, "Exact Fan");
    store.userNames.set(userAdj, "Adj Fan");
    store.userNames.set(userFar, "Far Fan");

    // Compute exact runs in over 1 from a dry run so we test 10 / 3 / 0 cleanly.
    const dryStore = new MemoryPredictionStore();
    const dryService = new BallService(dryStore, new InMemoryEventBus(), script);
    await dryService.ensureDemoMatch();
    let over1Runs = 0;
    while (true) {
      const ball = await dryService.recordNext(DEMO_MATCH_ID);
      if (ball.innings === 1 && ball.over === 1) {
        over1Runs += ball.totalRuns;
      }
      if (ball.legal && ball.ball === 6) {
        break;
      }
    }
    const exactBucket = bucketForRuns(over1Runs);
    const adjBucket = adjacentBuckets(exactBucket)[0] ?? "6-10";
    const farBucket =
      exactBucket === "0-5" ? "11+" : exactBucket === "11+" ? "0-5" : "11+";

    await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set("Authorization", `Bearer ${tokenFor(userExact)}`)
      .send({ innings: 1, over: 1, bucket: exactBucket })
      .expect(201);
    await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set("Authorization", `Bearer ${tokenFor(userAdj)}`)
      .send({ innings: 1, over: 1, bucket: adjBucket })
      .expect(201);
    if (exactBucket !== "6-10") {
      await request(app)
        .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
        .set("Authorization", `Bearer ${tokenFor(userFar)}`)
        .send({ innings: 1, over: 1, bucket: farBucket })
        .expect(201);
    }

    const leaderboardEvents: Array<Record<string, unknown>> = [];
    eventBus.subscribe(DEMO_MATCH_ID, (event) => {
      if (event.type === "leaderboard") {
        leaderboardEvents.push(event as unknown as Record<string, unknown>);
      }
    });

    while (true) {
      const ball = await ballService.recordNext(DEMO_MATCH_ID);
      if (ball.legal && ball.ball === 6) {
        break;
      }
    }

    expect(leaderboardEvents).toHaveLength(1);
    expect(leaderboardEvents[0]).not.toHaveProperty("seq");

    const publicBoard = await request(app).get(`/api/matches/${DEMO_MATCH_ID}/leaderboard`);
    expect(publicBoard.status).toBe(200);
    expect(publicBoard.body.leaderboard[0]).toMatchObject({
      rank: 1,
      userId: userExact,
      name: "Exact Fan",
      points: 10,
      predictions: 1,
    });
    expect(publicBoard.body.leaderboard[1]).toMatchObject({
      rank: 2,
      userId: userAdj,
      name: "Adj Fan",
      points: 3,
      predictions: 1,
    });
    if (exactBucket !== "6-10") {
      expect(publicBoard.body.leaderboard[2]).toMatchObject({
        rank: 3,
        userId: userFar,
        name: "Far Fan",
        points: 0,
        predictions: 1,
      });
    }

    // Play out the rest of cycle 1 so we verify final-over prediction targets cycle 2.
    while (true) {
      const ball = await ballService.recordNext(DEMO_MATCH_ID);
      if (ball.innings === script.finalOver.innings && ball.over === script.finalOver.over) {
        break;
      }
    }

    const nextCyclePick = await request(app)
      .post(`/api/matches/${DEMO_MATCH_ID}/predictions`)
      .set("Authorization", `Bearer ${tokenFor(userExact)}`)
      .send({ innings: 1, over: 1, bucket: "6-10" });
    expect(nextCyclePick.status).toBe(201);
    expect(nextCyclePick.body.prediction).toMatchObject({
      cycle: 2,
      innings: 1,
      over: 1,
      bucket: "6-10",
      points: null,
    });
  });
});
