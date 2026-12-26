import type { GeminiClient } from "../ai/geminiClient.js";
import { classifyAskQuestion } from "../ai/askMatch.js";
import type { AskIntent } from "../ai/askMatch.js";
import { calculateInningsStats, inningsTeamNames } from "../cricket/askStats.js";
import type { AskInningsStats } from "../cricket/askStats.js";
import { AppError } from "../errors/appError.js";
import type { MatchRepository } from "../repositories/matchRepository.js";
import type { MatchTeams, PlayerRef } from "../cricket/types.js";
import type { SlidingWindowRateLimiter } from "../ai/rateLimiter.js";

const REFUSAL = "I can only answer from this match's ball-by-ball data, and that isn't something it covers.";

function playerFromRoster(teams: MatchTeams, name: string | undefined): PlayerRef | null {
  if (!name) return null;
  const normalized = name.trim().toLocaleLowerCase("en-IN");
  const matches = [teams.home, teams.away]
    .flatMap((team) => team.players)
    .filter((player) => player.name.toLocaleLowerCase("en-IN") === normalized);
  const player = matches.length === 1 ? matches[0] : undefined;
  return player ? { id: player.id, name: player.name } : null;
}

function findPlayerStats<T extends { player: PlayerRef }>(
  rows: readonly T[],
  player: PlayerRef | null,
): T | null {
  if (!player) return null;
  return rows.find((row) => row.player.id === player.id) ?? null;
}

function formatOverCount(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function answerForIntent(
  intent: AskIntent,
  stats: AskInningsStats,
  teams: MatchTeams,
  battingTeamId: string,
  target: number | null,
  inningsComplete: boolean,
): string {
  const names = inningsTeamNames(teams, battingTeamId);
  switch (intent.intent) {
    case "score":
      return `${names.batting} are ${stats.runs}/${stats.wickets} after ${stats.overs} overs.`;
    case "top_scorer": {
      const highest = Math.max(0, ...stats.batters.map((batter) => batter.runs));
      if (highest === 0) return "No batter has scored yet in this innings.";
      const leaders = stats.batters.filter((batter) => batter.runs === highest);
      return `Top scorer${leaders.length > 1 ? "s" : ""}: ${leaders.map((batter) => `${batter.player.name} (${batter.runs})`).join(", ")}.`;
    }
    case "top_wicket_taker": {
      const highest = Math.max(0, ...stats.bowlers.map((bowler) => bowler.wickets));
      if (highest === 0) return "No bowler has taken a wicket in this innings yet.";
      const leaders = stats.bowlers.filter((bowler) => bowler.wickets === highest);
      return `Top wicket taker${leaders.length > 1 ? "s" : ""}: ${leaders.map((bowler) => `${bowler.player.name} (${bowler.wickets})`).join(", ")}.`;
    }
    case "batter_stats": {
      const player = playerFromRoster(teams, intent.player);
      const batter = findPlayerStats(stats.batters, player);
      return batter
        ? `${batter.player.name}: ${batter.runs} runs from ${batter.balls} balls, with ${batter.fours} fours and ${batter.sixes} sixes${batter.out ? "; out" : "; not out in the recorded balls"}.`
        : REFUSAL;
    }
    case "bowler_stats": {
      const player = playerFromRoster(teams, intent.player);
      const bowler = findPlayerStats(stats.bowlers, player);
      if (!bowler) return REFUSAL;
      const economy = bowler.legalBalls === 0 ? 0 : Number(((bowler.runs / bowler.legalBalls) * 6).toFixed(2));
      return `${bowler.player.name}: ${formatOverCount(bowler.legalBalls)} overs, ${bowler.runs} runs conceded, ${bowler.wickets} wickets, economy ${economy}.`;
    }
    case "run_rate":
      return `The run rate is ${stats.runRate} runs per over.`;
    case "required_rate": {
      if (target === null) return REFUSAL;
      const runsNeeded = Math.max(0, target - stats.runs);
      const ballsRemaining = Math.max(0, 120 - stats.legalBalls);
      if (runsNeeded === 0) return "The target has been reached.";
      if (inningsComplete) return `The innings is complete at ${stats.runs}/${stats.wickets}; the target of ${target} was not reached.`;
      if (ballsRemaining === 0) return `The target is ${target}; ${runsNeeded} runs remain with no legal balls left.`;
      const rate = Number(((runsNeeded / ballsRemaining) * 6).toFixed(2));
      return `${runsNeeded} runs are needed from ${ballsRemaining} legal balls; the required rate is ${rate} per over.`;
    }
    case "over_runs": {
      const currentOver = Math.min(20, Math.floor(stats.legalBalls / 6) + 1);
      const over = intent.over ?? currentOver;
      const overRuns = stats.overRuns[over];
      return overRuns === undefined
        ? REFUSAL
        : `Over ${over} went for ${overRuns} run${overRuns === 1 ? "" : "s"}.`;
    }
    case "innings_progress": {
      const completedOvers = Math.floor(stats.legalBalls / 6);
      const ballsInProgress = stats.legalBalls % 6;
      const extraDeliveryText = stats.illegalDeliveries === 0
        ? ""
        : `, including ${stats.illegalDeliveries} wide or no-ball delivery${stats.illegalDeliveries === 1 ? "" : "ies"}`;
      const progressText = ballsInProgress === 0
        ? `${completedOvers} complete over${completedOvers === 1 ? "" : "s"}`
        : `${completedOvers} complete over${completedOvers === 1 ? "" : "s"} and ${ballsInProgress} legal ball${ballsInProgress === 1 ? "" : "s"} in the next over`;
      return `${names.batting} are ${stats.overs} overs into the current innings (${progressText}). That is ${stats.legalBalls} legal ball${stats.legalBalls === 1 ? "" : "s"} across ${stats.deliveries} recorded deliver${stats.deliveries === 1 ? "y" : "ies"}${extraDeliveryText}.`;
    }
    case "boundaries":
      return `${stats.fours} four${stats.fours === 1 ? "" : "s"} and ${stats.sixes} six${stats.sixes === 1 ? "" : "es"} have been hit in this innings.`;
    case "extras":
      return `Extras: ${stats.extras.total} total (${stats.extras.wides} wides, ${stats.extras.noBalls} no-balls, ${stats.extras.byes} byes, ${stats.extras.legByes} leg-byes).`;
    case "last_wicket":
      return stats.lastWicket
        ? `The last wicket was ${stats.lastWicket.batter.name} at ${stats.lastWicket.runs}/${stats.lastWicket.wickets}, after ${stats.lastWicket.overs} overs.`
        : "No wicket has fallen in this innings yet.";
    case "unsupported":
      return REFUSAL;
  }
}

export class AskService {
  constructor(
    private readonly repository: MatchRepository,
    private readonly gemini: GeminiClient,
    private readonly limiter: SlidingWindowRateLimiter,
  ) {}

  async ask(matchId: string, userId: string, question: string): Promise<string> {
    if (!this.limiter.consume(userId)) {
      throw new AppError(429, "RATE_LIMITED", "You can ask up to 10 questions every minute");
    }

    const row = await this.repository.findById(matchId);
    if (!row) {
      throw new AppError(404, "MATCH_NOT_FOUND", `Match "${matchId}" was not found`);
    }

    const currentCycleBalls = await this.repository.getBallsForCycle(matchId, row.cycle);
    const players = [...row.teams.home.players, ...row.teams.away.players].map(({ id, name }) => ({ id, name }));
    const intent = await classifyAskQuestion(question, players, this.gemini);
    if (intent.intent === "unsupported") return REFUSAL;

    const innings = intent.innings ?? row.state.innings;
    const inningsState = row.state.inningsList[innings - 1];
    if (!inningsState) return REFUSAL;
    const stats = calculateInningsStats(currentCycleBalls, innings);
    return answerForIntent(
      intent,
      stats,
      row.teams,
      inningsState.battingTeamId,
      inningsState.target,
      inningsState.completed,
    );
  }
}
