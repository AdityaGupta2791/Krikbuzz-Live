import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { AuthSession } from "../api/auth.js";
import {
  ChatApiError,
  getChatHistory,
  postChatMessage,
} from "../api/chat.js";
import type { ChatMessage } from "../api/chat.js";
import type { MatchConnection } from "../hooks/useMatchSocket.js";

function mergeMessages(...groups: ReadonlyArray<ReadonlyArray<ChatMessage>>): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const group of groups) {
    for (const message of group) {
      byId.set(message.id, message);
    }
  }
  return [...byId.values()]
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
    .slice(-50);
}

export function ChatPanel({
  matchId,
  session,
  liveMessages,
  connection,
  onUnauthorized,
  onNavigate,
}: {
  matchId: string;
  session: AuthSession | null;
  liveMessages: ChatMessage[];
  connection: MatchConnection;
  onUnauthorized: () => void;
  onNavigate: (route: "/login" | "/signup") => void;
}) {
  const [history, setHistory] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [postedMessages, setPostedMessages] = useState<ChatMessage[]>([]);
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const historyLoadedRef = useRef(false);
  const messages = mergeMessages(history, liveMessages, postedMessages);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    if (!historyLoadedRef.current) {
      setLoading(true);
    }
    setHistoryError(null);

    void getChatHistory(matchId, controller.signal)
      .then((loaded) => {
        if (active) {
          setHistory((current) => mergeMessages(current, loaded));
          historyLoadedRef.current = true;
          setLoading(false);
        }
      })
      .catch((error: unknown) => {
        if (!active || controller.signal.aborted) {
          return;
        }
        setHistoryError(error instanceof Error ? error.message : "Could not load chat history.");
        setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [connection, historyAttempt, matchId]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const text = draft.trim();
    if (!session || !text || text.length > 300 || sending) {
      return;
    }

    setSending(true);
    setSendError(null);
    try {
      const message = await postChatMessage(matchId, session.token, text);
      setPostedMessages((current) => mergeMessages(current, [message]));
      setDraft("");
    } catch (error: unknown) {
      if (error instanceof ChatApiError && error.statusCode === 401) {
        onUnauthorized();
        return;
      }
      setSendError(
        error instanceof Error ? error.message : "Your message could not be sent.",
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-5" id="match-panel-chat" role="tabpanel" aria-labelledby="match-tab-chat">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-white/90">Match chat</h2>
          <p className="mt-1 text-xs text-white/60">Keep it about the cricket. Messages are limited to 300 characters.</p>
        </div>
        <span className="rounded-full border border-white/10 px-2.5 py-1 text-[0.68rem] text-white/55" aria-live="polite">
          {connection === "live" ? "Live chat" : "Chat reconnects with the match"}
        </span>
      </div>

      <section
        className="max-h-[26rem] min-h-40 overflow-y-auto rounded-xl border border-white/[0.08] bg-black/10 p-3 sm:p-4"
        aria-label="Recent chat messages"
        aria-live="polite"
        aria-relevant="additions text"
        role="log"
      >
        {loading && messages.length === 0 ? (
          <div className="space-y-3" aria-busy="true">
            <div className="h-12 animate-pulse motion-reduce:animate-none rounded-lg bg-white/[0.04]" />
            <div className="h-12 animate-pulse motion-reduce:animate-none rounded-lg bg-white/[0.04]" />
            <p className="text-center text-xs text-white/60">Loading chat…</p>
          </div>
        ) : historyError && messages.length === 0 ? (
          <div className="py-6 text-center" role="alert">
            <p className="text-sm text-rose-200">{historyError}</p>
            <button
              className="mt-3 rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-white/75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b]"
              onClick={() => setHistoryAttempt((attempt) => attempt + 1)}
              type="button"
            >
              Retry chat history
            </button>
          </div>
        ) : messages.length === 0 ? (
          <p className="py-10 text-center text-sm text-white/60">No messages yet. Start the matchday conversation.</p>
        ) : (
          <ol className="space-y-3">
            {messages.map((message) => (
              <li className="flex items-start gap-2.5" key={message.id}>
                <span
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/[0.08] text-[0.65rem] font-bold text-[#d6fa8c]"
                  aria-hidden="true"
                >
                  {message.name.trim().slice(0, 1).toLocaleUpperCase("en-IN")}
                </span>
                <div className="min-w-0 flex-1 rounded-lg bg-white/[0.035] px-3 py-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <span className="truncate text-xs font-semibold text-white/80">{message.name}</span>
                    <time className="shrink-0 text-[0.62rem] text-white/60" dateTime={message.createdAt}>
                      {new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </time>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-5 text-white/75">{message.text}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      {!session ? (
        <div className="rounded-xl border border-white/10 bg-white/[0.025] p-4">
          <p className="text-sm font-medium text-white/85">Sign in to join the chat.</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <a
              className="rounded-lg bg-[#c9f26b] px-4 py-2 text-xs font-semibold text-[#172019] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b]"
              href="/login"
              onClick={(event) => {
                event.preventDefault();
                onNavigate("/login");
              }}
            >
              Sign in
            </a>
            <a
              className="rounded-lg border border-white/15 px-4 py-2 text-xs font-semibold text-white/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b]"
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
      ) : (
        <form className="space-y-2" onSubmit={(event) => void handleSubmit(event)}>
          <label className="block text-xs font-semibold text-white/65" htmlFor="chat-message">
            Your message
          </label>
          <textarea
            aria-describedby="chat-message-count"
            className="min-h-20 w-full resize-y rounded-xl border border-white/10 bg-[#101719] px-3 py-2.5 text-sm text-white outline-none placeholder:text-white/60 focus:border-[#c9f26b]/70 focus:ring-2 focus:ring-[#c9f26b]/15"
            id="chat-message"
            maxLength={300}
            onChange={(event) => {
              setDraft(event.target.value);
              setSendError(null);
            }}
            placeholder="React to the latest delivery…"
            value={draft}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[0.68rem] text-white/60" id="chat-message-count">{draft.length}/300 characters</span>
            <button
              className="rounded-lg bg-[#c9f26b] px-4 py-2 text-xs font-semibold text-[#172019] transition hover:bg-[#d7f88b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b] disabled:cursor-not-allowed disabled:opacity-50"
              disabled={sending || draft.trim().length === 0 || draft.trim().length > 300}
              type="submit"
            >
              {sending ? "Sending…" : "Send message"}
            </button>
          </div>
          {sendError && <p className="text-xs text-rose-200" role="alert">{sendError}</p>}
        </form>
      )}
    </div>
  );
}
