import { useCallback, useEffect, useState } from "react";
import type { AuthSession } from "../api/auth.js";
import {
  getLeaderboard,
  getMyPredictions,
  PredictionApiError,
  submitPrediction,
} from "../api/predictions.js";
import type {
  LeaderboardEntry,
  NextOver,
  PredictionBucket,
  PredictionRecord,
} from "../api/predictions.js";

const BUCKETS: ReadonlyArray<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: "0-5", label: "0–5", hint: "Tight over" },
  { value: "6-10", label: "6–10", hint: "Balanced" },
  { value: "11+", label: "11+", hint: "Big over" },
];

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function pointsBadgeClass(points: number | null): string {
  if (points === 10) {
    return "border-[#c9f26b]/35 bg-[#c9f26b]/15 text-[#d6fa8c]";
  }
  if (points === 3) {
    return "border-amber-300/30 bg-amber-300/10 text-amber-200";
  }
  if (points === 0) {
    return "border-white/10 bg-white/[0.04] text-white/60";
  }
  return "border-white/15 bg-white/[0.06] text-white/75";
}

function pointsLabel(points: number | null): string {
  if (points === null) {
    return "Pending";
  }
  return `${points} pt${points === 1 ? "" : "s"}`;
}

export function PredictPanel({
  matchId,
  session,
  liveLeaderboard,
  matchCycle,
  lastBallKey,
  onUnauthorized,
  onNavigate,
}: {
  matchId: string;
  session: AuthSession | null;
  liveLeaderboard: LeaderboardEntry[] | null;
  matchCycle: number;
  lastBallKey: string;
  onUnauthorized: () => void;
  onNavigate: (route: "/login" | "/signup") => void;
}) {
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(true);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);

  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [nextOver, setNextOver] = useState<NextOver | null>(null);
  const [mineLoading, setMineLoading] = useState(false);
  const [mineError, setMineError] = useState<string | null>(null);

  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>("6-10");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  const loadLeaderboard = useCallback(async (signal?: AbortSignal) => {
    setLeaderboardLoading(true);
    setLeaderboardError(null);
    try {
      const entries = await getLeaderboard(matchId, signal);
      if (!signal?.aborted) {
        setLeaderboard(entries);
      }
    } catch (error: unknown) {
      if (!signal?.aborted && !isAbortError(error)) {
        setLeaderboardError(
          error instanceof Error ? error.message : "Could not load leaderboard.",
        );
      }
    } finally {
      if (!signal?.aborted) {
        setLeaderboardLoading(false);
      }
    }
  }, [matchId]);

  const loadMine = useCallback(async (token: string, signal?: AbortSignal) => {
    setMineLoading(true);
    setMineError(null);
    try {
      const data = await getMyPredictions(matchId, token, signal);
      if (!signal?.aborted) {
        setMyPredictions(data.predictions);
        setNextOver(data.nextOver);
      }
    } catch (error: unknown) {
      if (signal?.aborted || isAbortError(error)) {
        return;
      }
      if (error instanceof PredictionApiError && error.statusCode === 401) {
        onUnauthorized();
        return;
      }
      setMineError(
        error instanceof Error ? error.message : "Could not load your predictions.",
      );
    } finally {
      if (!signal?.aborted) {
        setMineLoading(false);
      }
    }
  }, [matchId, onUnauthorized]);

  useEffect(() => {
    const controller = new AbortController();
    void loadLeaderboard(controller.signal);
    return () => controller.abort();
  }, [loadLeaderboard]);

  useEffect(() => {
    if (liveLeaderboard !== null) {
      setLeaderboard(liveLeaderboard);
      setLeaderboardLoading(false);
      setLeaderboardError(null);
    }
  }, [liveLeaderboard]);

  useEffect(() => {
    if (!session) {
      setMyPredictions([]);
      setNextOver(null);
      setMineError(null);
      setMineLoading(false);
      return;
    }
    const controller = new AbortController();
    void loadMine(session.token, controller.signal);
    return () => controller.abort();
  }, [loadMine, session, lastBallKey]);

  const existingNextPick = nextOver
    ? myPredictions.find(
        (entry) =>
          entry.cycle === nextOver.cycle &&
          entry.innings === nextOver.innings &&
          entry.over === nextOver.over,
      ) ?? null
    : null;

  async function handleSubmit(): Promise<void> {
    if (!session || !nextOver || existingNextPick || submitting) {
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    setSubmitSuccess(null);

    try {
      const created = await submitPrediction(matchId, session.token, {
        innings: nextOver.innings,
        over: nextOver.over,
        bucket: selectedBucket,
      });
      setMyPredictions((current) => [created, ...current]);
      setSubmitSuccess(`Locked ${created.bucket} runs for Innings ${created.innings}, Over ${created.over}.`);
    } catch (error: unknown) {
      if (error instanceof PredictionApiError && error.statusCode === 401) {
        onUnauthorized();
        return;
      }
      setSubmitError(
        error instanceof Error ? error.message : "Could not save your prediction.",
      );
      void loadMine(session.token);
    } finally {
      setSubmitting(false);
    }
  }

  const nextOverHeading = nextOver
    ? nextOver.cycle > matchCycle
      ? `Next match · Innings ${nextOver.innings}, Over ${nextOver.over}`
      : `Innings ${nextOver.innings} · Over ${nextOver.over}`
    : "Next over";

  return (
    <div className="space-y-8" id="match-panel-predict" role="tabpanel" aria-labelledby="match-tab-predict">
      <section aria-labelledby="predict-picker-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-white/90" id="predict-picker-heading">Predict next over</h2>
          <span className="text-xs text-white/60">Exact: 10 pts · Adjacent: 3 pts</span>
        </div>

        {!session ? (
          <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.025] p-4 sm:p-5">
            <p className="text-sm font-medium text-white/85">Sign in to make over-by-over predictions.</p>
            <p className="mt-1 text-xs leading-5 text-white/60">
              Predict the total runs (including extras) before the over’s first ball is bowled and climb the live leaderboard.
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <a
                className="rounded-lg bg-[#c9f26b] px-4 py-2 text-xs font-semibold text-[#172019] transition hover:bg-[#d7f88b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b]"
                href="/login"
                onClick={(event) => {
                  event.preventDefault();
                  onNavigate("/login");
                }}
              >
                Sign in
              </a>
              <a
                className="rounded-lg border border-white/15 px-4 py-2 text-xs font-semibold text-white/80 transition hover:border-white/30 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b]"
                href="/signup"
                onClick={(event) => {
                  event.preventDefault();
                  onNavigate("/signup");
                }}
              >
                Create account
              </a>
            </div>
          </div>
        ) : mineLoading && !nextOver ? (
          <div className="mt-3 h-28 animate-pulse motion-reduce:animate-none rounded-xl border border-white/[0.08] bg-white/[0.025]" />
        ) : mineError && !nextOver ? (
          <div className="mt-3 rounded-xl border border-rose-400/20 bg-rose-400/10 p-4 text-sm text-rose-200" role="alert">
            <p>{mineError}</p>
            <button
              className="mt-3 rounded-lg border border-rose-300/30 px-3 py-1.5 text-xs font-semibold text-rose-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b]"
              onClick={() => void loadMine(session.token)}
              type="button"
            >
              Retry
            </button>
          </div>
        ) : (
          <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.025] p-4 sm:p-5">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#c9f26b]">
              {nextOverHeading}
            </p>
            <p className="mt-1 text-xs text-white/60">
              Total runs in this over, including wides, no-balls, byes, and leg-byes.
            </p>

            {existingNextPick ? (
              <div className="mt-4 rounded-lg border border-[#c9f26b]/25 bg-[#c9f26b]/[0.07] px-3.5 py-3 text-sm text-[#d6fa8c]">
                Picked <strong className="font-bold">{existingNextPick.bucket} runs</strong> — locked in until the over finishes.
              </div>
            ) : (
              <>
                <div className="mt-4 grid grid-cols-3 gap-2" role="group" aria-label="Runs bucket">
                  {BUCKETS.map((bucket) => {
                    const active = selectedBucket === bucket.value;
                    return (
                      <button
                        aria-pressed={active}
                        className={`rounded-xl border px-2 py-3 text-center transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b] ${
                          active
                            ? "border-[#c9f26b]/60 bg-[#c9f26b]/15 text-[#d6fa8c]"
                            : "border-white/10 bg-white/[0.02] text-white/75 hover:border-white/25 hover:text-white"
                        }`}
                        key={bucket.value}
                        onClick={() => {
                          setSelectedBucket(bucket.value);
                          setSubmitError(null);
                        }}
                        type="button"
                      >
                        <span className="block text-sm font-bold tabular-nums">{bucket.label}</span>
                        <span className="mt-0.5 block text-[0.65rem] text-white/60">{bucket.hint}</span>
                      </button>
                    );
                  })}
                </div>
                <button
                  className="mt-4 w-full rounded-lg bg-[#c9f26b] px-4 py-2.5 text-sm font-semibold text-[#172019] transition hover:bg-[#d7f88b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b] disabled:opacity-50 sm:w-auto"
                  disabled={submitting || !nextOver}
                  onClick={() => void handleSubmit()}
                  type="button"
                >
                  {submitting ? "Locking…" : "Lock prediction"}
                </button>
              </>
            )}

            {submitError && (
              <p className="mt-3 rounded-lg border border-rose-400/20 bg-rose-400/10 px-3 py-2 text-xs text-rose-200" role="alert">
                {submitError}
              </p>
            )}
            {submitSuccess && !submitError && (
              <p className="mt-3 text-xs text-[#d6fa8c]" aria-live="polite">
                {submitSuccess}
              </p>
            )}
          </div>
        )}
      </section>

      {session && (
        <section aria-labelledby="my-predictions-heading">
          <h2 className="text-sm font-semibold text-white/90" id="my-predictions-heading">My predictions</h2>
          {mineError && (
            <p className="mt-2 text-xs text-rose-200" role="alert">{mineError}</p>
          )}
          {myPredictions.length === 0 ? (
            <p className="mt-3 rounded-xl border border-white/10 bg-white/[0.025] px-4 py-5 text-sm text-white/55">
              You haven’t made any predictions yet.
            </p>
          ) : (
            <ul className="mt-3 space-y-2" aria-label="Your recent predictions">
              {myPredictions.slice(0, 12).map((item) => (
                <li
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-white/[0.025] px-3.5 py-3 text-xs"
                  key={item.id}
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-white/85">
                      Innings {item.innings} · Over {item.over}
                    </p>
                    <p className="mt-0.5 text-[0.68rem] text-white/60">
                      Pick: <strong className="font-semibold text-white/70">{item.bucket} runs</strong>
                      {item.cycle !== matchCycle ? ` · Cycle ${item.cycle}` : ""}
                    </p>
                  </div>
                  <span className={`shrink-0 rounded-full border px-2.5 py-1 text-[0.68rem] font-semibold tabular-nums ${pointsBadgeClass(item.points)}`}>
                    {pointsLabel(item.points)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section aria-labelledby="leaderboard-heading">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-white/90" id="leaderboard-heading">Leaderboard</h2>
          <button
            className="rounded-lg border border-white/10 px-2.5 py-1.5 text-[0.7rem] font-semibold text-white/65 transition hover:border-white/25 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b]"
            onClick={() => void loadLeaderboard()}
            type="button"
          >
            Refresh
          </button>
        </div>

        {leaderboardLoading && leaderboard.length === 0 ? (
          <div className="mt-3 h-32 animate-pulse motion-reduce:animate-none rounded-xl border border-white/[0.08] bg-white/[0.025]" />
        ) : leaderboardError ? (
          <div className="mt-3 rounded-xl border border-rose-400/20 bg-rose-400/10 p-4 text-sm text-rose-200" role="alert">
            <p>{leaderboardError}</p>
            <button
              className="mt-3 rounded-lg border border-rose-300/30 px-3 py-1.5 text-xs font-semibold text-rose-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b]"
              onClick={() => void loadLeaderboard()}
              type="button"
            >
              Try again
            </button>
          </div>
        ) : leaderboard.length === 0 ? (
          <p className="mt-3 rounded-xl border border-white/10 bg-white/[0.025] px-4 py-5 text-sm text-white/55">
            No scored predictions yet. Points appear automatically after each over ends.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-xl border border-white/[0.08]">
            <table className="w-full min-w-[300px] border-collapse text-left text-xs">
              <thead className="bg-white/[0.045] text-[0.65rem] uppercase tracking-wide text-white/60">
                <tr>
                  <th className="w-12 px-3 py-2.5 font-semibold">#</th>
                  <th className="px-2 py-2.5 font-semibold">Fan</th>
                  <th className="px-2 py-2.5 text-right font-semibold">Picks</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Pts</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.map((entry) => {
                  const isMe = session?.user.id === entry.userId;
                  return (
                    <tr
                      className={`border-t border-white/[0.06] ${isMe ? "bg-[#c9f26b]/[0.07]" : ""}`}
                      key={entry.userId}
                    >
                      <td className="px-3 py-3 font-semibold tabular-nums text-white/60">{entry.rank}</td>
                      <th className="max-w-44 truncate px-2 py-3 font-medium text-white/90" scope="row">
                        {entry.name}
                        {isMe && <span className="ml-1.5 text-[0.65rem] font-semibold text-[#c9f26b]">You</span>}
                      </th>
                      <td className="px-2 py-3 text-right tabular-nums text-white/60">{entry.predictions}</td>
                      <td className="px-3 py-3 text-right font-bold tabular-nums text-white">{entry.points}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
