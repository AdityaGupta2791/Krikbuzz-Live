import type { Pool, PoolClient } from "pg";
import {
  adjacentBuckets,
  bucketForRuns,
  type LeaderboardEntry,
} from "../cricket/predictions.js";
import { buildScoreSummary } from "../cricket/rules.js";
import type {
  BallMessage,
  MatchState,
  MatchStatus,
  MatchTeams,
  ScoreSnapshot,
} from "../cricket/types.js";
import { AppError } from "../errors/appError.js";
import { beginTransaction } from "./transaction.js";

export interface MatchRow {
  id: string;
  title: string;
  teams: MatchTeams;
  lastSeq: number;
  cycle: number;
  scriptPos: number;
  state: MatchState;
}

export interface MatchSeed {
  id: string;
  title: string;
  teams: MatchTeams;
  state: MatchState;
}

export interface TeamSummary {
  id: string;
  name: string;
  shortName: string;
}

export interface MatchSummary {
  id: string;
  title: string;
  teams: {
    home: TeamSummary;
    away: TeamSummary;
  };
  status: MatchStatus;
  innings: 1 | 2;
  cycle: number;
  lastSeq: number;
  score: ScoreSnapshot;
}

export interface NextBallUpdate {
  cycle: number;
  scriptPos: number;
  state: MatchState;
  ball: BallMessage;
  commentaryKey?: string;
  scoreOver?: boolean;
}

export interface RecordBallResult {
  ball: BallMessage;
  leaderboard: LeaderboardEntry[] | null;
}

export interface MatchRepository {
  ensureMatch(seed: MatchSeed): Promise<void>;
  listMatches(): Promise<MatchSummary[]>;
  findById(matchId: string): Promise<MatchRow | null>;
  getBallsSince(matchId: string, sinceSeq: number): Promise<BallMessage[]>;
  getBallsForCycle(matchId: string, cycle: number): Promise<BallMessage[]>;
  getRecentBalls(matchId: string, limit: number): Promise<BallMessage[]>;
  recordNextBall(
    matchId: string,
    buildNext: (row: MatchRow) => NextBallUpdate,
  ): Promise<RecordBallResult>;
  deleteBallsOlderThanHours(hours: number): Promise<number>;
}

interface RawLeaderboardRow {
  user_id: string;
  name: string;
  points: number;
  predictions: number;
}

export async function queryLeaderboard(
  queryable: Pick<Pool | PoolClient, "query">,
  matchId: string,
): Promise<LeaderboardEntry[]> {
  const result = await queryable.query<RawLeaderboardRow>(
    `SELECT
       p.user_id,
       u.name,
       SUM(p.points)::int AS points,
       COUNT(*)::int AS predictions,
       COUNT(*) FILTER (WHERE p.points = 10)::int AS exact_hits
     FROM predictions p
     JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1 AND p.points IS NOT NULL
     GROUP BY p.user_id, u.name
     ORDER BY points DESC, exact_hits DESC, u.name ASC
     LIMIT 50`,
    [matchId],
  );
  return result.rows.map((row, index) => ({
    rank: index + 1,
    userId: row.user_id,
    name: row.name,
    points: row.points,
    predictions: row.predictions,
  }));
}

interface RawMatchRow {
  id: string;
  title: string;
  teams: MatchTeams;
  last_seq: number;
  cycle: number;
  script_pos: number;
  state: MatchState;
}

interface RawBallPayloadRow {
  payload: BallMessage;
}

function mapMatchRow(row: RawMatchRow): MatchRow {
  return {
    id: row.id,
    title: row.title,
    teams: row.teams,
    lastSeq: row.last_seq,
    cycle: row.cycle,
    scriptPos: row.script_pos,
    state: row.state,
  };
}

export function toMatchSummary(row: MatchRow): MatchSummary {
  return {
    id: row.id,
    title: row.title,
    teams: {
      home: {
        id: row.teams.home.id,
        name: row.teams.home.name,
        shortName: row.teams.home.shortName,
      },
      away: {
        id: row.teams.away.id,
        name: row.teams.away.name,
        shortName: row.teams.away.shortName,
      },
    },
    status: row.state.status,
    innings: row.state.innings,
    cycle: row.cycle,
    lastSeq: row.lastSeq,
    score: buildScoreSummary(row.state),
  };
}

export class PostgresMatchRepository implements MatchRepository {
  constructor(private readonly pool: Pool) {}

  async ensureMatch(seed: MatchSeed): Promise<void> {
    await this.pool.query(
      `INSERT INTO matches (id, title, teams, last_seq, cycle, script_pos, state)
       VALUES ($1, $2, $3::jsonb, 0, 1, 0, $4::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [seed.id, seed.title, JSON.stringify(seed.teams), JSON.stringify(seed.state)],
    );
  }

  async listMatches(): Promise<MatchSummary[]> {
    const result = await this.pool.query<RawMatchRow>(
      `SELECT id, title, teams, last_seq, cycle, script_pos, state
       FROM matches
       ORDER BY id ASC`,
    );
    return result.rows.map((row) => toMatchSummary(mapMatchRow(row)));
  }

  async findById(matchId: string): Promise<MatchRow | null> {
    const result = await this.pool.query<RawMatchRow>(
      `SELECT id, title, teams, last_seq, cycle, script_pos, state
       FROM matches
       WHERE id = $1`,
      [matchId],
    );
    const row = result.rows[0];
    return row ? mapMatchRow(row) : null;
  }

  async getBallsSince(matchId: string, sinceSeq: number): Promise<BallMessage[]> {
    const result = await this.pool.query<RawBallPayloadRow>(
      `SELECT payload
       FROM balls
       WHERE match_id = $1 AND seq > $2
       ORDER BY seq ASC`,
      [matchId, sinceSeq],
    );
    return result.rows.map((row) => row.payload);
  }

  async getBallsForCycle(matchId: string, cycle: number): Promise<BallMessage[]> {
    const result = await this.pool.query<RawBallPayloadRow>(
      `SELECT payload
       FROM balls
       WHERE match_id = $1 AND cycle = $2
       ORDER BY seq ASC`,
      [matchId, cycle],
    );
    return result.rows.map((row) => row.payload);
  }

  async getRecentBalls(matchId: string, limit: number): Promise<BallMessage[]> {
    const result = await this.pool.query<RawBallPayloadRow>(
      `SELECT payload
       FROM (
         SELECT seq, payload
         FROM balls
         WHERE match_id = $1
         ORDER BY seq DESC
         LIMIT $2
       ) recent
       ORDER BY seq ASC`,
      [matchId, limit],
    );
    return result.rows.map((row) => row.payload);
  }

  async recordNextBall(
    matchId: string,
    buildNext: (row: MatchRow) => NextBallUpdate,
  ): Promise<RecordBallResult> {
    const client = await this.pool.connect();
    try {
      await beginTransaction(client);

      const locked = await client.query<RawMatchRow>(
        `SELECT id, title, teams, last_seq, cycle, script_pos, state
         FROM matches
         WHERE id = $1
         FOR UPDATE`,
        [matchId],
      );
      const rawRow = locked.rows[0];
      if (!rawRow) {
        await client.query("ROLLBACK");
        throw new AppError(404, "MATCH_NOT_FOUND", `Match "${matchId}" was not found`);
      }

      const row = mapMatchRow(rawRow);
      const update = buildNext(row);

      await client.query(
        `INSERT INTO balls (
           match_id, seq, cycle, innings, over_no, payload, commentary, commentary_source, commentary_key
         )
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)`,
        [
          matchId,
          update.ball.seq,
          update.ball.cycle,
          update.ball.innings,
          update.ball.over,
          JSON.stringify(update.ball),
          update.ball.commentary,
          update.ball.commentarySource,
          update.commentaryKey ?? null,
        ],
      );

      await client.query(
        `UPDATE matches
         SET last_seq = $2, cycle = $3, script_pos = $4, state = $5::jsonb
         WHERE id = $1`,
        [
          matchId,
          update.ball.seq,
          update.cycle,
          update.scriptPos,
          JSON.stringify(update.state),
        ],
      );

      let leaderboard: LeaderboardEntry[] | null = null;
      if (update.scoreOver) {
        const totalResult = await client.query<{ total_runs: number }>(
          `SELECT COALESCE(SUM((payload->>'totalRuns')::int), 0)::int AS total_runs
           FROM balls
           WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_no = $4`,
          [matchId, update.ball.cycle, update.ball.innings, update.ball.over],
        );
        const totalRuns = totalResult.rows[0]?.total_runs ?? 0;
        const actualBucket = bucketForRuns(totalRuns);
        const adjacent = adjacentBuckets(actualBucket);

        const scored = await client.query(
          `UPDATE predictions
           SET points = CASE
             WHEN bucket = $5 THEN 10
             WHEN bucket = ANY($6::text[]) THEN 3
             ELSE 0
           END
           WHERE match_id = $1
             AND cycle = $2
             AND innings = $3
             AND over_no = $4
             AND points IS NULL`,
          [
            matchId,
            update.ball.cycle,
            update.ball.innings,
            update.ball.over,
            actualBucket,
            adjacent,
          ],
        );
        if ((scored.rowCount ?? 0) > 0) {
          leaderboard = await queryLeaderboard(client, matchId);
        }
      }

      await client.query("COMMIT");
      return { ball: update.ball, leaderboard };
    } catch (error: unknown) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async deleteBallsOlderThanHours(hours: number): Promise<number> {
    const result = await this.pool.query(
      `DELETE FROM balls
       WHERE created_at < now() - make_interval(hours => $1)`,
      [hours],
    );
    return result.rowCount ?? 0;
  }
}
