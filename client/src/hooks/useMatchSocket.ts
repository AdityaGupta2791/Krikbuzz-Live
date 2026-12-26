import { useCallback, useEffect, useRef, useState } from "react";
import { ballMessageSchema, commentaryMessageSchema, getBallsSince, getMatchDetail } from "../api/match.js";
import type { BallMessage, CommentaryMessage, MatchDetail } from "../api/match.js";
import { chatEventSchema } from "../api/chat.js";
import type { ChatMessage } from "../api/chat.js";
import { leaderboardMessageSchema } from "../api/predictions.js";
import type { LeaderboardEntry } from "../api/predictions.js";
import { getInningsSummaries, inningsSummaryEventSchema } from "../api/inningsSummary.js";
import type { InningsSummary } from "../api/inningsSummary.js";

export type MatchConnection = "connecting" | "live" | "reconnecting" | "catching-up";

interface MatchSocketState {
  detail: MatchDetail | null;
  balls: BallMessage[];
  chatMessages: ChatMessage[];
  leaderboard: LeaderboardEntry[] | null;
  inningsSummaries: InningsSummary[];
  summariesError: string | null;
  loading: boolean;
  error: string | null;
  connection: MatchConnection;
  retry: () => void;
  refreshScorecard: () => Promise<void>;
  scorecardLoading: boolean;
  scorecardError: string | null;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function mergeInningsSummary(
  current: InningsSummary[],
  incoming: InningsSummary,
): InningsSummary[] {
  return [
    ...current.filter((summary) => !(summary.cycle === incoming.cycle && summary.innings === incoming.innings)),
    incoming,
  ]
    .sort((left, right) => right.cycle - left.cycle || right.innings - left.innings)
    .slice(0, 20);
}

function getWebSocketUrl(matchId: string, since: number): URL {
  const url = new URL("/ws", window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("matchId", matchId);
  url.searchParams.set("since", String(since));
  return url;
}

export function useMatchSocket(matchId: string): MatchSocketState {
  const [detail, setDetail] = useState<MatchDetail | null>(null);
  const [balls, setBalls] = useState<BallMessage[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[] | null>(null);
  const [inningsSummaries, setInningsSummaries] = useState<InningsSummary[]>([]);
  const [summariesError, setSummariesError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [connection, setConnection] = useState<MatchConnection>("connecting");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [scorecardLoading, setScorecardLoading] = useState(false);
  const [scorecardError, setScorecardError] = useState<string | null>(null);
  const scorecardControllerRef = useRef<AbortController | null>(null);

  const retry = useCallback(() => setLoadAttempt((attempt) => attempt + 1), []);

  const refreshScorecard = useCallback(async () => {
    scorecardControllerRef.current?.abort();
    const controller = new AbortController();
    scorecardControllerRef.current = controller;
    setScorecardLoading(true);
    setScorecardError(null);

    try {
      const refreshed = await getMatchDetail(matchId, controller.signal);
      if (!controller.signal.aborted) {
        setDetail((current) => current
          ? { ...current, scorecard: refreshed.scorecard }
          : refreshed);
      }
    } catch (refreshError: unknown) {
      if (!controller.signal.aborted && !isAbortError(refreshError)) {
        setScorecardError(
          refreshError instanceof Error
            ? refreshError.message
            : "The scorecard could not be refreshed.",
        );
      }
    } finally {
      if (scorecardControllerRef.current === controller) {
        scorecardControllerRef.current = null;
        setScorecardLoading(false);
      }
    }
  }, [matchId]);

  useEffect(() => () => scorecardControllerRef.current?.abort(), []);

  useEffect(() => {
    let active = true;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let retryCount = 0;
    let sequence = 0;
    let cycle = 0;
    let innings: 1 | 2 = 1;
    let feed: BallMessage[] = [];
    let recovery: Promise<void> | null = null;
    let loaded = false;
    const pending = new Map<number, BallMessage>();
    const commentaryBySeq = new Map<number, CommentaryMessage>();
    const controller = new AbortController();

    setLoading(true);
    setError(null);
    setInningsSummaries([]);
    setSummariesError(null);
    setConnection("connecting");

    void getInningsSummaries(matchId, controller.signal)
      .then((summaries) => {
        if (!active) return;
        setInningsSummaries((current) => summaries.reduce(mergeInningsSummary, current));
        setSummariesError(null);
      })
      .catch((summaryLoadError: unknown) => {
        if (active && !controller.signal.aborted && !isAbortError(summaryLoadError)) {
          setSummariesError(
            summaryLoadError instanceof Error
              ? summaryLoadError.message
              : "Innings summaries could not be loaded.",
          );
        }
      });

    function applyBall(ball: BallMessage): void {
      if (ball.seq !== sequence + 1) {
        return;
      }
      const lateCommentary = commentaryBySeq.get(ball.seq);
      if (lateCommentary) {
        ball = { ...ball, commentary: lateCommentary.text, commentarySource: lateCommentary.source };
        commentaryBySeq.delete(ball.seq);
      }
      sequence = ball.seq;
      const cycleChanged = ball.cycle !== cycle;
      const inningsChanged = ball.innings !== innings;
      if (cycleChanged) {
        cycle = ball.cycle;
        feed = [];
      }
      if (inningsChanged) {
        innings = ball.innings;
      }
      feed = [...feed, ball].slice(-100);
      setBalls(feed);
      setDetail((current) => current
        ? {
            ...current,
            lastSeq: ball.seq,
            score: ball.score,
            match: {
              ...current.match,
              cycle: ball.cycle,
              innings: ball.innings,
              lastSeq: ball.seq,
              score: ball.score,
            },
          }
        : current);
      if (cycleChanged || inningsChanged) {
        void refreshScorecard();
      }
    }

    function applyCommentary(commentary: CommentaryMessage): void {
      if (commentary.ballSeq > sequence) {
        commentaryBySeq.set(commentary.ballSeq, commentary);
      }
      let updated = false;
      feed = feed.map((ball) => {
        if (ball.seq !== commentary.ballSeq) {
          return ball;
        }
        updated = true;
        return { ...ball, commentary: commentary.text, commentarySource: commentary.source };
      });
      if (updated) {
        setBalls(feed);
      }
      setDetail((current) => current
        ? {
            ...current,
            recentBalls: current.recentBalls.map((ball) => ball.seq === commentary.ballSeq
              ? { ...ball, commentary: commentary.text, commentarySource: commentary.source }
              : ball),
          }
        : current);
    }

    function closeForReplay(): void {
      if (socket?.readyState === WebSocket.OPEN) {
        socket.close(4000, "Reconnecting to recover delivery history");
      }
    }

    async function recoverPending(): Promise<void> {
      if (recovery) {
        return recovery;
      }

      const task = (async () => {
        setConnection("catching-up");
        while (active && pending.size > 0) {
          for (const pendingSeq of pending.keys()) {
            if (pendingSeq <= sequence) {
              pending.delete(pendingSeq);
            }
          }
          const next = pending.get(sequence + 1);
          if (next) {
            pending.delete(next.seq);
            applyBall(next);
            continue;
          }

          const before = sequence;
          let missing: BallMessage[];
          try {
            missing = await getBallsSince(matchId, sequence, controller.signal);
          } catch (recoveryError: unknown) {
            if (active && !controller.signal.aborted && !isAbortError(recoveryError)) {
              setConnection("reconnecting");
              closeForReplay();
            }
            return;
          }

          for (const ball of missing.sort((left, right) => left.seq - right.seq)) {
            if (ball.seq <= sequence) {
              continue;
            }
            if (ball.seq === sequence + 1) {
              applyBall(ball);
            } else {
              pending.set(ball.seq, ball);
            }
          }

          if (sequence === before) {
            setConnection("reconnecting");
            closeForReplay();
            return;
          }
        }

        if (active && pending.size === 0) {
          setConnection(socket?.readyState === WebSocket.OPEN ? "live" : "reconnecting");
        }
      })();
      recovery = task;
      try {
        await task;
      } finally {
        if (recovery === task) {
          recovery = null;
        }
      }
    }

    function scheduleReconnect(): void {
      if (!active || reconnectTimer !== null) {
        return;
      }
      setConnection("reconnecting");
      const delay = Math.min(500 * 2 ** retryCount, 5_000) + Math.floor(Math.random() * 251);
      retryCount += 1;
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        openSocket();
      }, delay);
    }

    function openSocket(): void {
      if (!active || !loaded) {
        return;
      }

      setConnection(retryCount === 0 ? "connecting" : "reconnecting");
      const nextSocket = new WebSocket(getWebSocketUrl(matchId, sequence));
      socket = nextSocket;
      nextSocket.onopen = () => {
        if (socket !== nextSocket) {
          return;
        }
        retryCount = 0;
        setConnection("live");
        if (pending.size > 0) {
          void recoverPending();
        }
      };
      nextSocket.onmessage = (event: MessageEvent<unknown>) => {
        if (typeof event.data !== "string") {
          return;
        }
        let raw: unknown;
        try {
          raw = JSON.parse(event.data) as unknown;
        } catch {
          return;
        }
        const chatParsed = chatEventSchema.safeParse(raw);
        if (chatParsed.success && chatParsed.data.matchId === matchId) {
          setChatMessages((current) => [
            ...current.filter((message) => message.id !== chatParsed.data.message.id),
            chatParsed.data.message,
          ].sort((left, right) => left.createdAt.localeCompare(right.createdAt)).slice(-50));
          return;
        }
        const commentaryParsed = commentaryMessageSchema.safeParse(raw);
        if (commentaryParsed.success && commentaryParsed.data.matchId === matchId) {
          applyCommentary(commentaryParsed.data);
          return;
        }
        const leaderboardParsed = leaderboardMessageSchema.safeParse(raw);
        if (leaderboardParsed.success) {
          setLeaderboard(leaderboardParsed.data.leaderboard);
          return;
        }
        const summaryParsed = inningsSummaryEventSchema.safeParse(raw);
        if (summaryParsed.success && summaryParsed.data.matchId === matchId) {
          setInningsSummaries((current) => mergeInningsSummary(current, summaryParsed.data));
          setSummariesError(null);
          return;
        }
        const parsed = ballMessageSchema.safeParse(raw);
        if (!parsed.success || parsed.data.matchId !== matchId || parsed.data.seq <= sequence) {
          return;
        }

        const ball = parsed.data;
        if (ball.seq === sequence + 1 && pending.size === 0) {
          applyBall(ball);
          return;
        }
        pending.set(ball.seq, ball);
        void recoverPending();
      };
      nextSocket.onerror = () => nextSocket.close();
      nextSocket.onclose = () => {
        if (socket === nextSocket) {
          socket = null;
        }
        scheduleReconnect();
      };
    }

    function reconnectImmediately(force = false): void {
      if (!active || !loaded || document.visibilityState === "hidden") {
        return;
      }
      if (
        !force &&
        socket &&
        (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
      ) {
        return;
      }
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (socket) {
        socket.onclose = null;
        socket.close();
        socket = null;
      }
      retryCount = Math.max(1, retryCount);
      openSocket();
    }

    const onOnline = () => {
      reconnectImmediately(true);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        reconnectImmediately(false);
      }
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibilityChange);

    async function start(): Promise<void> {
      try {
        const initial = await getMatchDetail(matchId, controller.signal);
        if (!active) {
          return;
        }
        sequence = initial.lastSeq;
        cycle = initial.match.cycle;
        innings = initial.match.innings;
        feed = initial.recentBalls
          .filter((ball) => ball.cycle === cycle && ball.seq <= sequence)
          .slice(-100);
        setDetail(initial);
        setBalls(feed);
        setLoading(false);
        loaded = true;
        openSocket();
      } catch (loadError: unknown) {
        if (active && !controller.signal.aborted && !isAbortError(loadError)) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "The match could not be loaded.",
          );
          setLoading(false);
          setConnection("reconnecting");
        }
      }
    }

    void start();

    return () => {
      active = false;
      controller.abort();
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (socket) {
        socket.onclose = null;
        socket.close();
      }
    };
  }, [loadAttempt, matchId, refreshScorecard]);

  return {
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
  };
}
