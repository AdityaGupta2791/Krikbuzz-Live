import { generateTemplateCommentary } from "../cricket/commentary.js";
import { commentaryCacheKey, commentaryFactsFromOutcome } from "../ai/commentary.js";
import { CommentaryCache } from "../ai/commentaryCache.js";
import {
  applyDelivery,
  buildScorecard,
  buildScoreSummary,
  createInitialMatchState,
} from "../cricket/rules.js";
import type { BallMessage, Scorecard, ScoreSnapshot } from "../cricket/types.js";
import { AppError } from "../errors/appError.js";
import type { EventBus } from "../realtime/eventBus.js";
import {
  type MatchRepository,
  type MatchSummary,
  toMatchSummary,
} from "../repositories/matchRepository.js";
import {
  DEMO_MATCH_ID,
  DEMO_MATCH_TITLE,
  type GeneratedScript,
} from "../simulator/scriptGenerator.js";

const DEFAULT_RECENT_BALLS_LIMIT = 50;

export interface CompletedInningsEvent {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
}

export type CompletedInningsHandler = (event: CompletedInningsEvent) => void | Promise<void>;

export interface MatchDetail {
  match: MatchSummary;
  score: ScoreSnapshot;
  scorecard: Scorecard;
  recentBalls: BallMessage[];
  lastSeq: number;
}

export class BallService {
  private readonly queues = new Map<string, Promise<void>>();

  constructor(
    private readonly repository: MatchRepository,
    private readonly eventBus: EventBus,
    private readonly script: GeneratedScript,
    private readonly commentaryCache = new CommentaryCache(),
    private readonly onInningsEnd?: CompletedInningsHandler,
  ) {}

  async ensureDemoMatch(): Promise<void> {
    await this.repository.ensureMatch({
      id: DEMO_MATCH_ID,
      title: DEMO_MATCH_TITLE,
      teams: this.script.teams,
      state: createInitialMatchState(this.script.teams),
    });
  }

  async listMatches(): Promise<MatchSummary[]> {
    return this.repository.listMatches();
  }

  async hasMatch(matchId: string): Promise<boolean> {
    const row = await this.repository.findById(matchId);
    return row !== null;
  }

  async getMatchDetail(matchId: string): Promise<MatchDetail> {
    const row = await this.repository.findById(matchId);
    if (!row) {
      throw new AppError(404, "MATCH_NOT_FOUND", `Match "${matchId}" was not found`);
    }

    const recentBalls = await this.repository.getRecentBalls(matchId, DEFAULT_RECENT_BALLS_LIMIT);
    return {
      match: toMatchSummary(row),
      score: buildScoreSummary(row.state),
      scorecard: buildScorecard(row.state, row.teams),
      recentBalls,
      lastSeq: row.lastSeq,
    };
  }

  async getBallsSince(matchId: string, sinceSeq: number): Promise<BallMessage[]> {
    const row = await this.repository.findById(matchId);
    if (!row) {
      throw new AppError(404, "MATCH_NOT_FOUND", `Match "${matchId}" was not found`);
    }

    return this.repository.getBallsSince(matchId, sinceSeq);
  }

  async recordNext(matchId: string): Promise<BallMessage> {
    return this.enqueue(matchId, async () => {
      let completedInnings: CompletedInningsEvent | null = null;
      const { ball, leaderboard } = await this.repository.recordNextBall(matchId, (row) => {
        const shouldWrap =
          row.scriptPos >= this.script.deliveries.length || row.state.status === "completed";
        const cycle = shouldWrap ? row.cycle + 1 : row.cycle;
        const scriptPos = shouldWrap ? 0 : row.scriptPos;
        const currentState = shouldWrap ? createInitialMatchState(row.teams) : row.state;

        const delivery = this.script.deliveries[scriptPos];
        if (!delivery) {
          throw new Error(`Script has no delivery at position ${scriptPos}`);
        }

        const { nextState, outcome } = applyDelivery(currentState, row.teams, delivery);
        if (outcome.inningsEnded) {
          completedInnings = { matchId: row.id, cycle, innings: outcome.innings };
        }
        const seq = row.lastSeq + 1;
        const commentaryFacts = commentaryFactsFromOutcome(outcome);
        const commentaryKey = commentaryCacheKey(commentaryFacts);
        const cachedCommentary = this.commentaryCache.get(commentaryKey);
        const commentary = cachedCommentary?.body ?? generateTemplateCommentary(outcome);

        const message: BallMessage = {
          type: "ball",
          seq,
          matchId: row.id,
          cycle,
          innings: outcome.innings,
          over: outcome.over,
          ball: outcome.ball,
          legal: outcome.legal,
          batter: outcome.batter,
          nonStriker: outcome.nonStriker,
          bowler: outcome.bowler,
          runsOffBat: outcome.runsOffBat,
          extraType: outcome.extraType,
          extraRuns: outcome.extraRuns,
          totalRuns: outcome.totalRuns,
          freeHit: outcome.freeHit,
          wicket: outcome.wicket,
          score: outcome.score,
          commentary,
          commentarySource: cachedCommentary ? "ai" : "template",
          ts: new Date().toISOString(),
        };

        return {
          cycle,
          scriptPos: scriptPos + 1,
          state: nextState,
          ball: message,
          commentaryKey,
          scoreOver: outcome.overEnded || outcome.inningsEnded,
        };
      });

      await this.eventBus.publish(ball);
      if (leaderboard !== null) {
        await this.eventBus.publish({
          type: "leaderboard",
          matchId: ball.matchId,
          leaderboard,
        });
      }
      if (completedInnings && this.onInningsEnd) {
        try {
          void Promise.resolve(this.onInningsEnd(completedInnings)).catch((error: unknown) => {
            console.warn("Could not schedule an innings summary", {
              matchId,
              error: error instanceof Error ? error.name : "UnknownError",
            });
          });
        } catch (error: unknown) {
          console.warn("Could not schedule an innings summary", {
            matchId,
            error: error instanceof Error ? error.name : "UnknownError",
          });
        }
      }
      return ball;
    });
  }

  async simulate(matchId: string, count: number): Promise<BallMessage[]> {
    const balls: BallMessage[] = [];
    for (let index = 0; index < count; index += 1) {
      balls.push(await this.recordNext(matchId));
    }
    return balls;
  }

  async pruneOldBalls(retentionHours: number): Promise<number> {
    return this.repository.deleteBallsOlderThanHours(retentionHours);
  }

  private enqueue<T>(matchId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(matchId) ?? Promise.resolve();
    const run = previous.then(task, task);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    this.queues.set(matchId, tail);
    void tail.finally(() => {
      if (this.queues.get(matchId) === tail) {
        this.queues.delete(matchId);
      }
    });
    return run;
  }
}
