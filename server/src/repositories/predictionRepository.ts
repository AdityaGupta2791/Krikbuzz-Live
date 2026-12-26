import type { Pool } from "pg";
import type {
  LeaderboardEntry,
  OverRef,
  PredictionBucket,
  PredictionRecord,
} from "../cricket/predictions.js";
import type { MatchState } from "../cricket/types.js";
import { AppError } from "../errors/appError.js";
import { beginTransaction } from "./transaction.js";
import { queryLeaderboard } from "./matchRepository.js";

export interface MatchLockSnapshot {
  id: string;
  cycle: number;
  status: MatchState["status"];
  lastDelivery: OverRef | null;
}

export interface SubmitPredictionInput {
  userId: string;
  matchId: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
}

export interface PredictionRepository {
  submitPrediction(
    input: SubmitPredictionInput,
    resolveCycle: (snapshot: MatchLockSnapshot) => number | null,
  ): Promise<PredictionRecord>;
  getUserPredictions(
    matchId: string,
    userId: string,
  ): Promise<{ snapshot: MatchLockSnapshot; predictions: PredictionRecord[] }>;
  getLeaderboard(matchId: string): Promise<LeaderboardEntry[]>;
}

interface RawMatchSnapshotRow {
  id: string;
  cycle: number;
  state: MatchState;
}

interface RawLastBallRow {
  innings: 1 | 2;
  over_no: number;
}

interface RawPredictionRow {
  id: string;
  match_id: string;
  cycle: number;
  innings: 1 | 2;
  over_no: number;
  bucket: PredictionBucket;
  points: number | null;
  created_at: Date;
}

function mapPredictionRow(row: RawPredictionRow): PredictionRecord {
  return {
    id: row.id,
    matchId: row.match_id,
    cycle: row.cycle,
    innings: row.innings,
    over: row.over_no,
    bucket: row.bucket,
    points: row.points,
    createdAt: row.created_at.toISOString(),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

export class PostgresPredictionRepository implements PredictionRepository {
  constructor(private readonly pool: Pool) {}

  async submitPrediction(
    input: SubmitPredictionInput,
    resolveCycle: (snapshot: MatchLockSnapshot) => number | null,
  ): Promise<PredictionRecord> {
    const client = await this.pool.connect();
    try {
      await beginTransaction(client);

      // FOR SHARE serialises prediction checks against the ball writer's FOR UPDATE lock.
      const matchResult = await client.query<RawMatchSnapshotRow>(
        `SELECT id, cycle, state
         FROM matches
         WHERE id = $1
         FOR SHARE`,
        [input.matchId],
      );
      const matchRow = matchResult.rows[0];
      if (!matchRow) {
        await client.query("ROLLBACK");
        throw new AppError(404, "MATCH_NOT_FOUND", `Match "${input.matchId}" was not found`);
      }

      const lastBallResult = await client.query<RawLastBallRow>(
        `SELECT innings, over_no
         FROM balls
         WHERE match_id = $1 AND cycle = $2
         ORDER BY seq DESC
         LIMIT 1`,
        [input.matchId, matchRow.cycle],
      );
      const lastBall = lastBallResult.rows[0];
      const snapshot: MatchLockSnapshot = {
        id: matchRow.id,
        cycle: matchRow.cycle,
        status: matchRow.state.status,
        lastDelivery: lastBall
          ? { innings: lastBall.innings, over: lastBall.over_no }
          : null,
      };

      const targetCycle = resolveCycle(snapshot);
      if (targetCycle === null) {
        await client.query("ROLLBACK");
        throw new AppError(
          409,
          "OVER_LOCKED",
          "Predictions are locked once an over has started",
        );
      }

      const inserted = await client.query<RawPredictionRow>(
        `INSERT INTO predictions (user_id, match_id, cycle, innings, over_no, bucket)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, match_id, cycle, innings, over_no, bucket, points, created_at`,
        [
          input.userId,
          input.matchId,
          targetCycle,
          input.innings,
          input.over,
          input.bucket,
        ],
      );
      const row = inserted.rows[0];
      if (!row) {
        throw new Error("Prediction insert did not return a row");
      }

      await client.query("COMMIT");
      return mapPredictionRow(row);
    } catch (error: unknown) {
      await client.query("ROLLBACK").catch(() => undefined);
      if (isUniqueViolation(error)) {
        throw new AppError(
          409,
          "ALREADY_PREDICTED",
          "You have already predicted this over",
        );
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async getUserPredictions(
    matchId: string,
    userId: string,
  ): Promise<{ snapshot: MatchLockSnapshot; predictions: PredictionRecord[] }> {
    const matchResult = await this.pool.query<RawMatchSnapshotRow>(
      `SELECT id, cycle, state
       FROM matches
       WHERE id = $1`,
      [matchId],
    );
    const matchRow = matchResult.rows[0];
    if (!matchRow) {
      throw new AppError(404, "MATCH_NOT_FOUND", `Match "${matchId}" was not found`);
    }

    const lastBallResult = await this.pool.query<RawLastBallRow>(
      `SELECT innings, over_no
       FROM balls
       WHERE match_id = $1 AND cycle = $2
       ORDER BY seq DESC
       LIMIT 1`,
      [matchId, matchRow.cycle],
    );
    const lastBall = lastBallResult.rows[0];

    const predictionsResult = await this.pool.query<RawPredictionRow>(
      `SELECT id, match_id, cycle, innings, over_no, bucket, points, created_at
       FROM predictions
       WHERE match_id = $1 AND user_id = $2
       ORDER BY cycle DESC, innings DESC, over_no DESC
       LIMIT 50`,
      [matchId, userId],
    );

    return {
      snapshot: {
        id: matchRow.id,
        cycle: matchRow.cycle,
        status: matchRow.state.status,
        lastDelivery: lastBall
          ? { innings: lastBall.innings, over: lastBall.over_no }
          : null,
      },
      predictions: predictionsResult.rows.map(mapPredictionRow),
    };
  }

  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
    const exists = await this.pool.query<{ id: string }>(
      `SELECT id FROM matches WHERE id = $1`,
      [matchId],
    );
    if (!exists.rows[0]) {
      throw new AppError(404, "MATCH_NOT_FOUND", `Match "${matchId}" was not found`);
    }

    return queryLeaderboard(this.pool, matchId);
  }
}
