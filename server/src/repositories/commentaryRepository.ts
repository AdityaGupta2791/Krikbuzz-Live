import type { Pool } from "pg";
import type { CachedCommentary } from "../ai/commentaryCache.js";

export interface UpdatedCommentaryBall {
  matchId: string;
  seq: number;
}

export interface CommentaryRepository {
  getAll(): Promise<CachedCommentary[]>;
  save(entry: CachedCommentary): Promise<void>;
  updateExistingBalls(key: string, body: string): Promise<UpdatedCommentaryBall[]>;
}

interface RawCommentaryRow {
  key: string;
  body: string;
  model: string | null;
}

interface RawUpdatedBallRow {
  match_id: string;
  seq: number;
}

export class PostgresCommentaryRepository implements CommentaryRepository {
  constructor(private readonly pool: Pool) {}

  async getAll(): Promise<CachedCommentary[]> {
    const result = await this.pool.query<RawCommentaryRow>(
      "SELECT key, body, model FROM commentary_cache",
    );
    return result.rows.map((row) => ({ key: row.key, body: row.body, model: row.model }));
  }

  async save(entry: CachedCommentary): Promise<void> {
    await this.pool.query(
      `INSERT INTO commentary_cache (key, body, model)
       VALUES ($1, $2, $3)
       ON CONFLICT (key) DO UPDATE SET body = EXCLUDED.body, model = EXCLUDED.model`,
      [entry.key, entry.body, entry.model],
    );
  }

  async updateExistingBalls(key: string, body: string): Promise<UpdatedCommentaryBall[]> {
    const result = await this.pool.query<RawUpdatedBallRow>(
      `UPDATE balls
       SET commentary = $2,
           commentary_source = 'ai',
           payload = jsonb_set(
             jsonb_set(payload, '{commentary}', to_jsonb($2::text), true),
             '{commentarySource}', to_jsonb('ai'::text), true
           )
       WHERE commentary_key = $1 AND commentary_source = 'template'
       RETURNING match_id, seq`,
      [key, body],
    );
    return result.rows.map((row) => ({ matchId: row.match_id, seq: row.seq }));
  }
}
