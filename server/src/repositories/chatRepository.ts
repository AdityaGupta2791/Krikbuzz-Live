import type { Pool } from "pg";
import { AppError } from "../errors/appError.js";

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  createdAt: string;
}

export interface ChatRepository {
  getRecentMessages(matchId: string, limit: number): Promise<ChatMessage[]>;
  createMessage(matchId: string, userId: string, text: string): Promise<ChatMessage>;
}

interface RawChatMessageRow {
  id: string;
  match_id: string;
  user_id: string;
  name: string;
  body: string;
  created_at: Date;
}

function toChatMessage(row: RawChatMessageRow): ChatMessage {
  return {
    id: row.id,
    matchId: row.match_id,
    userId: row.user_id,
    name: row.name,
    text: row.body,
    createdAt: row.created_at.toISOString(),
  };
}

export class PostgresChatRepository implements ChatRepository {
  constructor(private readonly pool: Pool) {}

  async getRecentMessages(matchId: string, limit: number): Promise<ChatMessage[]> {
    const match = await this.pool.query<{ id: string }>(
      "SELECT id FROM matches WHERE id = $1",
      [matchId],
    );
    if (!match.rows[0]) {
      throw new AppError(404, "MATCH_NOT_FOUND", `Match '${matchId}' was not found`);
    }

    const result = await this.pool.query<RawChatMessageRow>(
      `SELECT c.id::text AS id, c.match_id, c.user_id, u.name, c.body, c.created_at
       FROM chat_messages c
       JOIN users u ON u.id = c.user_id
       WHERE c.match_id = $1
       ORDER BY c.id DESC
       LIMIT $2`,
      [matchId, limit],
    );
    return result.rows.reverse().map(toChatMessage);
  }

  async createMessage(matchId: string, userId: string, text: string): Promise<ChatMessage> {
    const match = await this.pool.query<{ id: string }>(
      "SELECT id FROM matches WHERE id = $1",
      [matchId],
    );
    if (!match.rows[0]) {
      throw new AppError(404, "MATCH_NOT_FOUND", `Match '${matchId}' was not found`);
    }

    const result = await this.pool.query<RawChatMessageRow>(
      `INSERT INTO chat_messages (match_id, user_id, body)
       VALUES ($1, $2, $3)
       RETURNING id::text AS id, match_id, user_id,
         (SELECT name FROM users WHERE id = $2) AS name,
         body, created_at`,
      [matchId, userId, text],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error("Chat message insert did not return a row");
    }
    return toChatMessage(row);
  }
}
