import type { LeaderboardEntry } from "../cricket/predictions.js";
import type { BallMessage } from "../cricket/types.js";
import type { ChatMessage } from "../repositories/chatRepository.js";

export interface LeaderboardMessage {
  type: "leaderboard";
  matchId: string;
  leaderboard: LeaderboardEntry[];
}

export interface ChatMessageEvent {
  type: "chat";
  matchId: string;
  message: ChatMessage;
}

export interface CommentaryMessageEvent {
  type: "commentary";
  matchId: string;
  ballSeq: number;
  text: string;
  source: "ai";
}

export interface InningsSummaryMessageEvent {
  type: "innings_summary";
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  battingTeam: string;
  summary: string;
  highlights: string[];
  source: "ai" | "template";
  createdAt: string;
}

export type MatchEvent =
  | BallMessage
  | LeaderboardMessage
  | ChatMessageEvent
  | CommentaryMessageEvent
  | InningsSummaryMessageEvent;

export type MatchEventHandler = (event: MatchEvent) => void;

export interface EventBus {
  publish(event: MatchEvent): Promise<void>;
  subscribe(matchId: string, handler: MatchEventHandler): () => void;
}

export class InMemoryEventBus implements EventBus {
  private readonly listenersByMatch = new Map<string, Set<MatchEventHandler>>();

  async publish(event: MatchEvent): Promise<void> {
    const listeners = this.listenersByMatch.get(event.matchId);
    if (!listeners || listeners.size === 0) {
      return;
    }

    for (const handler of listeners) {
      try {
        handler(event);
      } catch (error: unknown) {
        console.error("EventBus subscriber failed", error);
      }
    }
  }

  subscribe(matchId: string, handler: MatchEventHandler): () => void {
    let listeners = this.listenersByMatch.get(matchId);
    if (!listeners) {
      listeners = new Set();
      this.listenersByMatch.set(matchId, listeners);
    }
    listeners.add(handler);

    return () => {
      const current = this.listenersByMatch.get(matchId);
      if (!current) {
        return;
      }
      current.delete(handler);
      if (current.size === 0) {
        this.listenersByMatch.delete(matchId);
      }
    };
  }
}
