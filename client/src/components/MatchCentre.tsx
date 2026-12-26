import { useEffect, useRef, useState } from "react";
import type { AuthSession } from "../api/auth.js";
import { useMatchSocket } from "../hooks/useMatchSocket.js";
import type { MatchConnection } from "../hooks/useMatchSocket.js";
import type { BallMessage, ScorecardInnings } from "../api/match.js";
import type { InningsSummary } from "../api/inningsSummary.js";
import { scoreAnnouncementsForBalls } from "../lib/scoreAnnouncements.js";
import { summariesForCycle } from "../lib/inningsSummaryView.js";
import { ChatPanel } from "./ChatPanel.js";
import { AskPanel } from "./AskPanel.js";
import { PredictPanel } from "./PredictPanel.js";

type MatchTab = "live" | "scorecard" | "predict" | "chat" | "ask";
const MATCH_TABS: readonly MatchTab[] = ["live", "scorecard", "predict", "chat", "ask"];
const MATCH_TAB_LABELS: Record<MatchTab, string> = {
  live: "Live",
  scorecard: "Scorecard",
  predict: "Predict",
  chat: "Chat",
  ask: "Ask",
};

function formatDeliveryOver(ball: BallMessage): string {
  return `${Math.max(0, ball.over - 1)}.${ball.ball}`;
}

function deliveryLabel(ball: BallMessage): string {
  if (ball.wicket) {
    return "W";
  }
  if (ball.extraType === "wide") {
    return `Wd${ball.totalRuns > 1 ? ball.totalRuns : ""}`;
  }
  if (ball.extraType === "noball") {
    return `Nb${ball.runsOffBat > 0 ? `+${ball.runsOffBat}` : ""}`;
  }
  if (ball.extraType === "bye") {
    return `B${ball.totalRuns}`;
  }
  if (ball.extraType === "legbye") {
    return `Lb${ball.totalRuns}`;
  }
  return ball.totalRuns === 0 ? "·" : String(ball.totalRuns);
}

function deliveryTone(ball: BallMessage): string {
  if (ball.wicket) {
    return "border-rose-300/30 bg-rose-400/15 text-rose-200";
  }
  if (ball.totalRuns === 4 || ball.totalRuns === 6) {
    return "border-[#c9f26b]/30 bg-[#c9f26b]/15 text-[#d6fa8c]";
  }
  return "border-white/10 bg-white/[0.045] text-white/80";
}

function ConnectionBadge({ status }: { status: MatchConnection }) {
  const copy = {
    connecting: "Connecting",
    live: "Live",
    reconnecting: "Reconnecting",
    "catching-up": "Catching up",
  }[status] ?? "Connecting";
  const dotClass = status === "live"
    ? "bg-[#c9f26b]"
    : status === "catching-up"
      ? "animate-pulse motion-reduce:animate-none bg-amber-300"
      : "animate-pulse motion-reduce:animate-none bg-white/50";

  return (
    <span className="inline-flex shrink-0 items-center gap-2 rounded-full border border-white/10 bg-black/15 px-2.5 py-1.5 text-[0.68rem] font-semibold text-white/75" aria-live="polite">
      <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} aria-hidden="true" />
      {copy}
    </span>
  );
}

function Scoreboard({
  title,
  inningsNumber,
  battingTeam,
  bowlingTeam,
  legalBalls,
  runs,
  wickets,
  overs,
  runRate,
  target,
  status,
}: {
  title: string;
  inningsNumber: 1 | 2;
  battingTeam: { name: string; shortName: string };
  bowlingTeam: { name: string; shortName: string };
  legalBalls: number;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  target: number | null;
  status: MatchConnection;
}) {
  return (
    <section className="sticky top-0 z-20 -mx-5 border-b border-white/10 bg-[#101719]/95 px-5 py-4 backdrop-blur-xl sm:static sm:mx-0 sm:rounded-2xl sm:border sm:px-5 sm:py-5" aria-label="Live scoreboard">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-xs font-semibold uppercase tracking-[0.12em] text-white/55">{title}</h1>
          <p className="mt-1 text-[0.68rem] text-white/60">
            Innings {inningsNumber} · {battingTeam.name} batting
          </p>
        </div>
        <ConnectionBadge status={status} />
      </div>
      <div className="mt-4 flex items-end justify-between gap-3 sm:mt-5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-white/85">{battingTeam.shortName}</p>
          <p className="mt-1 text-[0.65rem] text-white/60">Batting</p>
        </div>
        <div className="shrink-0 text-center">
          <p className="text-3xl font-semibold leading-none tracking-tight tabular-nums sm:text-4xl">{runs}/{wickets}</p>
          <p className="mt-2 text-xs font-medium text-white/60">{overs} overs</p>
        </div>
        <div className="min-w-0 flex-1 text-right">
          <p className="truncate text-sm font-semibold text-white/85">{bowlingTeam.shortName}</p>
          <p className="mt-1 text-[0.65rem] text-white/60">Bowling</p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 border-t border-white/[0.07] pt-3 text-[0.7rem] text-white/55">
        <span>Run rate <strong className="font-semibold text-white/85">{runRate.toFixed(2)}</strong></span>
        {target !== null && <span>Target <strong className="font-semibold text-white/85">{target}</strong></span>}
        {runs === 0 && wickets === 0 && legalBalls === 0 && <span>Waiting for the first ball</span>}
      </div>
    </section>
  );
}

function LivePanel({
  balls,
  summaries,
  summaryError,
}: {
  balls: BallMessage[];
  summaries: InningsSummary[];
  summaryError: string | null;
}) {
  const recent = balls.slice(-6);
  const feed = balls.slice(-12).reverse();

  return (
    <div className="space-y-6" id="match-panel-live" role="tabpanel" aria-labelledby="match-tab-live">
      {summaries.length > 0 ? (
        <section className="space-y-3" aria-labelledby="innings-summaries-heading">
          <h2 className="text-sm font-semibold text-white/90" id="innings-summaries-heading">Innings summaries</h2>
          {summaries.map((summary) => (
            <article
              className="rounded-xl border border-[#c9f26b]/20 bg-[#c9f26b]/[0.045] p-4 sm:p-5"
              aria-labelledby={`innings-summary-${summary.cycle}-${summary.innings}`}
              key={`${summary.cycle}-${summary.innings}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white/90" id={`innings-summary-${summary.cycle}-${summary.innings}`}>
                  {summary.battingTeam} · Innings {summary.innings}
                </h3>
                <span className="text-[0.65rem] font-semibold uppercase tracking-wide text-[#c9f26b]/80">
                  {summary.source === "ai" ? "AI summary" : "Facts summary"}
                </span>
              </div>
              <p className="mt-1 text-xs text-white/60">Cycle {summary.cycle} · Completed</p>
              <p className="mt-3 text-sm leading-6 text-white/90">{summary.summary}</p>
              <ul className="mt-3 space-y-2 text-xs leading-5 text-white/75">
                {summary.highlights.map((highlight, index) => (
                  <li className="rounded-lg border border-white/[0.08] bg-black/10 px-3 py-2" key={`${summary.cycle}-${summary.innings}-${index}`}>
                    {highlight}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </section>
      ) : summaryError ? (
        <p className="rounded-xl border border-rose-300/20 bg-rose-400/[0.06] px-4 py-3 text-sm text-rose-100" role="status">{summaryError}</p>
      ) : null}
      <section aria-labelledby="recent-heading">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-white/90" id="recent-heading">Last 6 balls</h2>
          <span className="text-xs text-white/60">Newest on the right</span>
        </div>
        {recent.length === 0 ? (
          <p className="mt-3 rounded-xl border border-white/10 bg-white/[0.025] px-4 py-5 text-sm text-white/55">
            No deliveries yet. The live feed will appear here when the innings begins.
          </p>
        ) : (
          <ol className="mt-3 flex flex-wrap gap-2" aria-label="Last six delivery results">
            {recent.map((ball) => (
              <li
                className={`grid h-11 min-w-11 place-items-center rounded-xl border px-2 text-sm font-bold tabular-nums ${deliveryTone(ball)}`}
                key={ball.seq}
                title={`${formatDeliveryOver(ball)}: ${ball.commentary}`}
                aria-label={`${formatDeliveryOver(ball)}, ${deliveryLabel(ball)}: ${ball.commentary}`}
              >
                {deliveryLabel(ball)}
              </li>
            ))}
          </ol>
        )}
      </section>

      <section aria-labelledby="feed-heading">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-white/90" id="feed-heading">Ball-by-ball</h2>
          {balls.length > 0 && <span className="text-xs text-white/60">Showing latest {feed.length}</span>}
        </div>
        {feed.length === 0 ? (
          <p className="mt-3 rounded-xl border border-white/10 bg-white/[0.025] px-4 py-5 text-sm text-white/55">
            Commentary will show here as each delivery is recorded.
          </p>
        ) : (
          <ol className="mt-3 space-y-2" aria-label="Recent ball commentary">
            {feed.map((ball) => (
              <li className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3 sm:p-4" key={ball.seq}>
                <div className="flex items-start gap-3">
                  <span className={`grid h-9 min-w-9 place-items-center rounded-lg border px-1 text-xs font-bold tabular-nums ${deliveryTone(ball)}`}>
                    {deliveryLabel(ball)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm leading-5 text-white/85">{ball.commentary}</p>
                    <p className="mt-1 text-[0.68rem] text-white/60">
                      {ball.commentarySource === "ai" ? "AI commentary" : "Match update"} · Over {formatDeliveryOver(ball)} · {ball.batter.name} · {ball.bowler.name}
                    </p>
                  </div>
                  {ball.wicket && <span className="text-[0.65rem] font-bold uppercase tracking-wide text-rose-200">Wicket</span>}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

function BattingTable({ innings }: { innings: ScorecardInnings }) {
  return (
    <section aria-labelledby="batting-heading">
      <h3 className="text-sm font-semibold text-white/90" id="batting-heading">Batting · {innings.battingTeam.name}</h3>
      {innings.batting.length === 0 ? (
        <p className="mt-3 text-sm text-white/60">No batting figures yet.</p>
      ) : (
        <div className="mt-3 overflow-x-auto rounded-xl border border-white/[0.08]">
          <table className="w-full min-w-[390px] border-collapse text-left text-xs">
            <thead className="bg-white/[0.045] text-[0.65rem] uppercase tracking-wide text-white/60">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Batter</th>
                <th className="px-2 py-2.5 text-right font-semibold">R</th>
                <th className="px-2 py-2.5 text-right font-semibold">B</th>
                <th className="px-2 py-2.5 text-right font-semibold">4s</th>
                <th className="px-2 py-2.5 text-right font-semibold">6s</th>
              </tr>
            </thead>
            <tbody>
              {innings.batting.map((batter) => (
                <tr className="border-t border-white/[0.06]" key={batter.playerId}>
                  <th className="max-w-48 px-3 py-3 text-left font-medium text-white/85" scope="row">
                    <span className="block truncate">{batter.name}</span>
                    <span className="mt-0.5 block truncate text-[0.65rem] font-normal text-white/60">
                      {batter.out ? batter.dismissal ?? "Out" : batter.runs > 0 || batter.balls > 0 ? "not out" : "yet to bat"}
                    </span>
                  </th>
                  <td className="px-2 py-3 text-right font-semibold tabular-nums text-white/90">{batter.runs}</td>
                  <td className="px-2 py-3 text-right tabular-nums text-white/65">{batter.balls}</td>
                  <td className="px-2 py-3 text-right tabular-nums text-white/65">{batter.fours}</td>
                  <td className="px-2 py-3 text-right tabular-nums text-white/65">{batter.sixes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function BowlingTable({ innings }: { innings: ScorecardInnings }) {
  return (
    <section aria-labelledby="bowling-heading">
      <h3 className="text-sm font-semibold text-white/90" id="bowling-heading">Bowling · {innings.bowlingTeam.name}</h3>
      {innings.bowling.length === 0 ? (
        <p className="mt-3 text-sm text-white/60">No bowling figures yet.</p>
      ) : (
        <div className="mt-3 overflow-x-auto rounded-xl border border-white/[0.08]">
          <table className="w-full min-w-[440px] border-collapse text-left text-xs">
            <thead className="bg-white/[0.045] text-[0.65rem] uppercase tracking-wide text-white/60">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Bowler</th>
                <th className="px-2 py-2.5 text-right font-semibold">O</th>
                <th className="px-2 py-2.5 text-right font-semibold">R</th>
                <th className="px-2 py-2.5 text-right font-semibold">W</th>
                <th className="px-3 py-2.5 text-right font-semibold">Econ</th>
              </tr>
            </thead>
            <tbody>
              {innings.bowling.map((bowler) => (
                <tr className="border-t border-white/[0.06]" key={bowler.playerId}>
                  <th className="px-3 py-3 text-left font-medium text-white/85" scope="row">{bowler.name}</th>
                  <td className="px-2 py-3 text-right tabular-nums text-white/65">{bowler.overs}</td>
                  <td className="px-2 py-3 text-right tabular-nums text-white/65">{bowler.runs}</td>
                  <td className="px-2 py-3 text-right font-semibold tabular-nums text-white/90">{bowler.wickets}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-white/65">{bowler.economy.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ScorecardPanel({
  inningsList,
  result,
  loading,
  error,
  onRefresh,
}: {
  inningsList: ScorecardInnings[];
  result: string | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}) {
  const [selectedInnings, setSelectedInnings] = useState(() => inningsList.at(-1)?.innings ?? 1);
  const innings = inningsList.find((entry) => entry.innings === selectedInnings) ?? inningsList.at(-1);

  useEffect(() => {
    if (inningsList.length > 0 && !inningsList.some((entry) => entry.innings === selectedInnings)) {
      setSelectedInnings(inningsList.at(-1)?.innings ?? 1);
    }
  }, [inningsList, selectedInnings]);

  return (
    <div className="space-y-6" id="match-panel-scorecard" role="tabpanel" aria-labelledby="match-tab-scorecard">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-white/90">Scorecard</h2>
          <p className="mt-1 text-xs text-white/60">Figures supplied by the match service.</p>
        </div>
        <button
          className="rounded-lg border border-white/10 px-3 py-2 text-xs font-semibold text-white/70 transition hover:border-white/25 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b] disabled:opacity-50"
          disabled={loading}
          onClick={onRefresh}
          type="button"
        >
          {loading ? "Refreshing…" : "Refresh figures"}
        </button>
      </div>
      {error && <p className="rounded-xl border border-rose-400/20 bg-rose-400/10 px-4 py-3 text-sm text-rose-200" role="alert">{error}</p>}
      {result && <p className="rounded-xl border border-[#c9f26b]/20 bg-[#c9f26b]/[0.06] px-4 py-3 text-sm font-medium text-[#d6fa8c]">{result}</p>}
      {inningsList.length === 0 ? (
        <p className="rounded-xl border border-white/10 bg-white/[0.025] px-4 py-5 text-sm text-white/55">The scorecard is waiting for innings data.</p>
      ) : (
        <>
          <div className="flex gap-2" role="group" aria-label="Choose innings">
            {inningsList.map((entry) => (
              <button
                aria-pressed={entry.innings === selectedInnings}
                className={`rounded-lg border px-3 py-2 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b] ${entry.innings === selectedInnings ? "border-[#c9f26b]/50 bg-[#c9f26b]/10 text-[#d6fa8c]" : "border-white/10 text-white/55 hover:text-white"}`}
                key={entry.innings}
                onClick={() => setSelectedInnings(entry.innings)}
                type="button"
              >
                Innings {entry.innings}
              </button>
            ))}
          </div>
          {innings && (
            <>
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] px-4 py-3">
                <p className="text-lg font-semibold tabular-nums text-white">{innings.total.runs}/{innings.total.wickets}</p>
                <p className="mt-1 text-xs text-white/60">{innings.battingTeam.name} · {innings.total.overs} overs · Extras {innings.extras.total}</p>
              </div>
              <BattingTable innings={innings} />
              <BowlingTable innings={innings} />
              {innings.fallOfWickets.length > 0 && (
                <section aria-labelledby="fall-heading">
                  <h3 className="text-sm font-semibold text-white/90" id="fall-heading">Fall of wickets</h3>
                  <ul className="mt-2 flex flex-wrap gap-2 text-xs text-white/60">
                    {innings.fallOfWickets.map((entry) => (
                      <li className="rounded-lg border border-white/[0.08] px-2.5 py-2" key={`${entry.wicket}-${entry.batter.id}`}>
                        {entry.wicket}-{entry.runs} ({entry.overs}) {entry.batter.name}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

export function MatchCentre({
  matchId,
  session,
  onUnauthorized,
  onNavigate,
}: {
  matchId: string;
  session: AuthSession | null;
  onUnauthorized: () => void;
  onNavigate: (route: "/login" | "/signup") => void;
}) {
  const [tab, setTab] = useState<MatchTab>("live");
  const [scoreAnnouncement, setScoreAnnouncement] = useState("");
  const lastAnnouncedSeq = useRef<number | null>(null);
  const initialFeedChecked = useRef(false);
  const {
    detail,
    balls,
    chatMessages,
    leaderboard,
    inningsSummaries,
    summariesError,
    loading,
    error,
    connection,
    retry,
    refreshScorecard,
    scorecardLoading,
    scorecardError,
  } = useMatchSocket(matchId);

  useEffect(() => {
    if (tab !== "scorecard") {
      return;
    }
    void refreshScorecard();
    const interval = window.setInterval(() => void refreshScorecard(), 15_000);
    return () => window.clearInterval(interval);
  }, [refreshScorecard, tab]);

  useEffect(() => {
    if (loading) return;

    const latestBall = balls.at(-1);
    if (!initialFeedChecked.current) {
      initialFeedChecked.current = true;
      lastAnnouncedSeq.current = latestBall?.seq ?? null;
      return;
    }
    if (!latestBall) return;

    const previousSeq = lastAnnouncedSeq.current;
    if (previousSeq === null) {
      lastAnnouncedSeq.current = latestBall.seq;
      if (connection === "live") {
        setScoreAnnouncement(scoreAnnouncementsForBalls([latestBall]));
      }
      return;
    }

    const newBalls = balls.filter((ball) => ball.seq > previousSeq);
    lastAnnouncedSeq.current = Math.max(previousSeq, latestBall.seq);
    if (connection !== "live") return;

    const announcement = scoreAnnouncementsForBalls(newBalls);
    if (announcement) setScoreAnnouncement(announcement);
  }, [balls, connection, loading]);

  if (loading) {
    return (
      <section className="mx-auto w-full max-w-5xl py-16" aria-live="polite" aria-busy="true">
        <div className="h-48 animate-pulse motion-reduce:animate-none rounded-2xl border border-white/[0.08] bg-white/[0.025]" />
        <p className="mt-4 text-center text-sm text-white/60">Loading match centre…</p>
      </section>
    );
  }

  if (error || !detail) {
    return (
      <section className="mx-auto w-full max-w-5xl py-16">
        <div className="rounded-2xl border border-rose-300/20 bg-rose-400/[0.06] p-5 sm:p-7">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-rose-200">Match unavailable</p>
          <h1 className="mt-2 text-2xl font-semibold text-white">We couldn’t load this match.</h1>
          <p className="mt-2 text-sm leading-6 text-white/60">{error ?? "The match service returned no match data."}</p>
          <button
            className="mt-5 rounded-lg bg-[#c9f26b] px-4 py-2.5 text-sm font-semibold text-[#172019] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b]"
            onClick={retry}
            type="button"
          >
            Try again
          </button>
        </div>
      </section>
    );
  }

  const battingTeam = detail.match.innings === 1
    ? detail.match.teams.home
    : detail.match.teams.away;
  const bowlingTeam = detail.match.innings === 1
    ? detail.match.teams.away
    : detail.match.teams.home;

  return (
    <section className="mx-auto w-full max-w-5xl pb-12 pt-3 sm:pt-8" id="match-centre" tabIndex={-1}>
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{scoreAnnouncement}</p>
      <Scoreboard
        battingTeam={battingTeam}
        bowlingTeam={bowlingTeam}
        inningsNumber={detail.match.innings}
        legalBalls={detail.score.legalBalls}
        overs={detail.score.overs}
        runRate={detail.score.runRate}
        runs={detail.score.runs}
        status={connection}
        target={detail.score.target}
        title={detail.match.title}
        wickets={detail.score.wickets}
      />
      <div className="mt-5 sm:mt-7">
        <div className="grid grid-cols-5 rounded-xl border border-white/10 bg-white/[0.025] p-1" role="tablist" aria-label="Match centre views">
          {MATCH_TABS.map((item, index) => (
            <button
              aria-controls={`match-panel-${item}`}
              aria-selected={tab === item}
              aria-label={MATCH_TAB_LABELS[item]}
              className={`rounded-lg px-1 py-2.5 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b] sm:px-2 sm:text-sm ${tab === item ? "bg-white/[0.09] text-white" : "text-white/60 hover:text-white/80"}`}
              id={`match-tab-${item}`}
              key={item}
              tabIndex={tab === item ? 0 : -1}
              onClick={() => setTab(item)}
              onKeyDown={(event) => {
                let targetIndex: number | null = null;
                if (event.key === "ArrowRight") {
                  targetIndex = (index + 1) % MATCH_TABS.length;
                } else if (event.key === "ArrowLeft") {
                  targetIndex = (index - 1 + MATCH_TABS.length) % MATCH_TABS.length;
                } else if (event.key === "Home") {
                  targetIndex = 0;
                } else if (event.key === "End") {
                  targetIndex = MATCH_TABS.length - 1;
                }
                if (targetIndex === null) {
                  return;
                }
                const nextTab = MATCH_TABS[targetIndex];
                if (!nextTab) {
                  return;
                }
                event.preventDefault();
                setTab(nextTab);
                document.getElementById(`match-tab-${nextTab}`)?.focus();
              }}
              role="tab"
              type="button"
            >
              {item === "scorecard" ? (
                <><span className="sm:hidden">Score</span><span className="hidden sm:inline">Scorecard</span></>
              ) : MATCH_TAB_LABELS[item]}
            </button>
          ))}
        </div>
        <div className="mt-5 rounded-2xl border border-white/[0.08] bg-white/[0.018] p-4 sm:mt-6 sm:p-6">
          <div hidden={tab !== "live"}>
            <LivePanel
              balls={balls}
              summaries={summariesForCycle(inningsSummaries, detail.match.cycle)}
              summaryError={summariesError}
            />
          </div>
          <div hidden={tab !== "scorecard"}>
            <ScorecardPanel
              error={scorecardError}
              inningsList={detail.scorecard.innings}
              loading={scorecardLoading}
              onRefresh={() => void refreshScorecard()}
              result={detail.scorecard.result}
            />
          </div>
          <div hidden={tab !== "predict"}>
            <PredictPanel
              lastBallKey={`${detail.match.cycle}-${detail.match.innings}-${detail.match.status}-${balls.at(-1)?.over ?? 0}-${balls.at(-1)?.ball === 6 && balls.at(-1)?.legal ? "end" : "mid"}`}
              liveLeaderboard={leaderboard}
              matchCycle={detail.match.cycle}
              matchId={matchId}
              onNavigate={onNavigate}
              onUnauthorized={onUnauthorized}
              session={session}
            />
          </div>
          <div hidden={tab !== "chat"}>
            <ChatPanel
              connection={connection}
              liveMessages={chatMessages}
              matchId={matchId}
              onNavigate={onNavigate}
              onUnauthorized={onUnauthorized}
              session={session}
            />
          </div>
          <div hidden={tab !== "ask"}>
            <AskPanel
              matchId={matchId}
              onNavigate={onNavigate}
              onUnauthorized={onUnauthorized}
              session={session}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
