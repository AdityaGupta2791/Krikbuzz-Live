import {
  fallbackInningsSummary,
  generateInningsSummary,
  inningsSummaryFactsHash,
} from "../ai/inningsSummary.js";
import type { GeminiClient } from "../ai/geminiClient.js";
import {
  calculateInningsSummaryFacts,
  type InningsSummaryFacts,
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
  private readonly aiEnhancements = new Map<string, Promise<void>>();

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
    if (existing?.factsHash === factsHash) {
      if (existing.source === "template") this.startAiEnhancement(existing, facts);
      return existing;
    }

    const content = fallbackInningsSummary(facts);
    const saved = await this.summaries.save({
      matchId,
      cycle,
      innings,
      factsHash,
      ...content,
      createdAt: new Date().toISOString(),
    });
    await this.publishSummary(saved, facts.battingTeam);
    this.startAiEnhancement(saved, facts);
    return saved;
  }

  private startAiEnhancement(
    record: InningsSummaryRecord,
    facts: InningsSummaryFacts,
  ): void {
    const key = `${record.matchId}:${record.cycle}:${record.innings}`;
    if (this.aiEnhancements.has(key)) return;

    const task = this.enhanceWithAi(record, facts).finally(() => {
      if (this.aiEnhancements.get(key) === task) this.aiEnhancements.delete(key);
    });
    this.aiEnhancements.set(key, task);
  }

  private async enhanceWithAi(
    record: InningsSummaryRecord,
    facts: InningsSummaryFacts,
  ): Promise<void> {
    try {
      const content = await generateInningsSummary(facts, this.gemini);
      if (content.source !== "ai") return;

      const saved = await this.summaries.save({
        ...record,
        ...content,
        createdAt: new Date().toISOString(),
      });
      await this.publishSummary(saved, facts.battingTeam);
    } catch (error: unknown) {
      console.warn("Could not enhance innings summary with Gemini", {
        matchId: record.matchId,
        cycle: record.cycle,
        innings: record.innings,
        error: error instanceof Error ? error.name : "UnknownError",
      });
    }
  }

  private async publishSummary(record: InningsSummaryRecord, battingTeam: string): Promise<void> {
    await this.eventBus.publish({
      type: "innings_summary" as const,
      matchId: record.matchId,
      cycle: record.cycle,
      innings: record.innings,
      battingTeam,
      summary: record.summary,
      highlights: record.highlights,
      source: record.source,
      createdAt: record.createdAt,
    });
  }
}
