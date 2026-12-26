import { generateInningsSummary, inningsSummaryFactsHash } from "../ai/inningsSummary.js";
import type { GeminiClient } from "../ai/geminiClient.js";
import {
  calculateInningsSummaryFacts,
  type InningsSummaryRecord,
} from "../cricket/inningsSummary.js";
import type { EventBus } from "../realtime/eventBus.js";
import type { InningsSummaryRepository } from "../repositories/inningsSummaryRepository.js";
import type { MatchRepository, MatchRow } from "../repositories/matchRepository.js";
import { AppError } from "../errors/appError.js";

export type InningsSummaryView = Omit<InningsSummaryRecord, "factsHash"> & {
  battingTeam: string;
};

function toView(record: InningsSummaryRecord, teams: MatchRow["teams"]): InningsSummaryView {
  return {
    matchId: record.matchId,
    cycle: record.cycle,
    innings: record.innings,
    battingTeam: record.innings === 1 ? teams.home.name : teams.away.name,
    summary: record.summary,
    highlights: record.highlights,
    source: record.source,
    createdAt: record.createdAt,
  };
}

export class InningsSummaryService {
  private readonly pending = new Map<string, Promise<InningsSummaryRecord | null>>();

  constructor(
    private readonly matches: Pick<MatchRepository, "findById" | "getBallsForCycle">,
    private readonly summaries: InningsSummaryRepository,
    private readonly gemini: GeminiClient,
    private readonly eventBus: EventBus,
  ) {}

  async list(matchId: string): Promise<InningsSummaryView[]> {
    const match = await this.matches.findById(matchId);
    if (!match) {
      throw new AppError(404, "MATCH_NOT_FOUND", `Match "${matchId}" was not found`);
    }
    return (await this.summaries.listForMatch(matchId)).map((record) => toView(record, match.teams));
  }

  generateForCompletedInnings(
    matchId: string,
    cycle: number,
    innings: 1 | 2,
  ): Promise<InningsSummaryRecord | null> {
    const key = `${matchId}:${cycle}:${innings}`;
    const pending = this.pending.get(key);
    if (pending) return pending;

    const task = this.generateAndSave(matchId, cycle, innings).finally(() => {
      if (this.pending.get(key) === task) this.pending.delete(key);
    });
    this.pending.set(key, task);
    return task;
  }

  async resumeCompletedInnings(matchId: string): Promise<void> {
    const match = await this.matches.findById(matchId);
    if (!match) return;
    for (const inningsState of match.state.inningsList) {
      if (!inningsState.completed) continue;
      void this.generateForCompletedInnings(matchId, match.cycle, inningsState.innings).catch((error: unknown) => {
        console.warn("Could not resume an innings summary", {
          matchId,
          cycle: match.cycle,
          innings: inningsState.innings,
          error: error instanceof Error ? error.name : "UnknownError",
        });
      });
    }
  }

  private async generateAndSave(
    matchId: string,
    cycle: number,
    innings: 1 | 2,
  ): Promise<InningsSummaryRecord | null> {
    const match = await this.matches.findById(matchId);
    if (!match) {
      throw new AppError(404, "MATCH_NOT_FOUND", `Match "${matchId}" was not found`);
    }
    const balls = await this.matches.getBallsForCycle(matchId, cycle);
    const inningsBalls = balls.filter((ball) => ball.innings === innings);
    const firstBall = inningsBalls[0];
    if (!firstBall) return null;
    const battingTeam = [match.teams.home, match.teams.away]
      .find((team) => team.players.some((player) => player.id === firstBall.batter.id));
    if (!battingTeam) return null;

    const facts = calculateInningsSummaryFacts(
      inningsBalls,
      innings,
      battingTeam.id,
      match.teams,
    );
    const factsHash = inningsSummaryFactsHash(facts);
    const existing = await this.summaries.get(matchId, cycle, innings);
    if (existing?.factsHash === factsHash) return existing;

    const content = await generateInningsSummary(facts, this.gemini);
    const saved = await this.summaries.save({
      matchId,
      cycle,
      innings,
      factsHash,
      ...content,
      createdAt: new Date().toISOString(),
    });
    const event = {
      type: "innings_summary" as const,
      matchId: saved.matchId,
      cycle: saved.cycle,
      innings: saved.innings,
      battingTeam: facts.battingTeam,
      summary: saved.summary,
      highlights: saved.highlights,
      source: saved.source,
      createdAt: saved.createdAt,
    };
    await this.eventBus.publish(event);
    return saved;
  }
}
