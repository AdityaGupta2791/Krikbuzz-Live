import type { Pool } from "pg";
import type { InningsSummaryRecord, InningsSummarySource } from "../cricket/inningsSummary.js";

export interface InningsSummaryRepository {
  get(matchId: string, cycle: number, innings: 1 | 2): Promise<InningsSummaryRecord | null>;
  listForMatch(matchId: string, limit?: number): Promise<InningsSummaryRecord[]>;
  save(summary: InningsSummaryRecord): Promise<InningsSummaryRecord>;
}

interface RawInningsSummaryRow {
  match_id: string;
  cycle: number;
  innings: 1 | 2;
  facts_hash: string;
  summary: string;
  highlights: string[];
  source: InningsSummarySource;
  created_at: Date;
}

function mapSummary(row: RawInningsSummaryRow): InningsSummaryRecord {
  return {
    matchId: row.match_id,
    cycle: row.cycle,
    innings: row.innings,
    factsHash: row.facts_hash,
    summary: row.summary,
    highlights: row.highlights,
    source: row.source,
    createdAt: row.created_at.toISOString(),
  };
}

const summaryColumns = "match_id, cycle, innings, facts_hash, summary, highlights, source, created_at";

export class PostgresInningsSummaryRepository implements InningsSummaryRepository {
  constructor(private readonly pool: Pool) {}

  async get(matchId: string, cycle: number, innings: 1 | 2): Promise<InningsSummaryRecord | null> {
    const result = await this.pool.query<RawInningsSummaryRow>(
      `SELECT ${summaryColumns}
       FROM innings_summaries
       WHERE match_id = $1 AND cycle = $2 AND innings = $3`,
      [matchId, cycle, innings],
    );
    const row = result.rows[0];
    return row ? mapSummary(row) : null;
  }

  async listForMatch(matchId: string, limit = 20): Promise<InningsSummaryRecord[]> {
    const result = await this.pool.query<RawInningsSummaryRow>(
      `SELECT ${summaryColumns}
       FROM innings_summaries
       WHERE match_id = $1
       ORDER BY cycle DESC, innings DESC
       LIMIT $2`,
      [matchId, limit],
    );
    return result.rows.map(mapSummary);
  }

  async save(summary: InningsSummaryRecord): Promise<InningsSummaryRecord> {
    const key = `${summary.matchId}:${summary.cycle}:${summary.innings}:${summary.factsHash}`;
    const result = await this.pool.query<RawInningsSummaryRow>(
      `INSERT INTO innings_summaries (
         key, match_id, cycle, innings, facts_hash, summary, highlights, source, created_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)
       ON CONFLICT (match_id, cycle, innings)
       DO UPDATE SET key = EXCLUDED.key,
                     facts_hash = EXCLUDED.facts_hash,
                     summary = EXCLUDED.summary,
                     highlights = EXCLUDED.highlights,
                     source = EXCLUDED.source,
                     created_at = EXCLUDED.created_at
       RETURNING ${summaryColumns}`,
      [
        key,
        summary.matchId,
        summary.cycle,
        summary.innings,
        summary.factsHash,
        summary.summary,
        JSON.stringify(summary.highlights),
        summary.source,
        summary.createdAt,
      ],
    );
    const row = result.rows[0];
    if (!row) throw new Error("Saved innings summary was not returned by the database");
    return mapSummary(row);
  }
}
