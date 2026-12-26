import { useState } from "react";
import type { FormEvent } from "react";
import type { AuthSession } from "../api/auth.js";
import { AskApiError, askMatch } from "../api/ask.js";

const examples = ["Who is the top scorer?", "What is the current score?", "How many boundaries have been hit?"];

export function AskPanel({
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
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmedQuestion = question.trim();
    if (!session || !trimmedQuestion || asking) return;
    setAsking(true);
    setError(null);
    setAnswer(null);
    try {
      setAnswer(await askMatch(matchId, session.token, trimmedQuestion));
    } catch (requestError: unknown) {
      if (requestError instanceof AskApiError && requestError.statusCode === 401) {
        onUnauthorized();
        return;
      }
      setError(requestError instanceof Error ? requestError.message : "The match assistant could not answer right now.");
    } finally {
      setAsking(false);
    }
  }

  return (
    <div className="space-y-5" id="match-panel-ask" role="tabpanel" aria-labelledby="match-tab-ask">
      <div>
        <h2 className="text-sm font-semibold text-white/90">Ask the match</h2>
        <p className="mt-1 text-xs text-white/60">Get answers from this match’s recorded ball-by-ball data.</p>
      </div>

      {!session ? (
        <div className="rounded-xl border border-white/10 bg-white/[0.025] p-4">
          <p className="text-sm font-medium text-white/85">Sign in to ask about the match.</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <a className="rounded-lg bg-[#c9f26b] px-4 py-2 text-xs font-semibold text-[#172019] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b]" href="/login" onClick={(event) => { event.preventDefault(); onNavigate("/login"); }}>Sign in</a>
            <a className="rounded-lg border border-white/15 px-4 py-2 text-xs font-semibold text-white/75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b]" href="/signup" onClick={(event) => { event.preventDefault(); onNavigate("/signup"); }}>Create account</a>
          </div>
        </div>
      ) : (
        <>
          <form aria-busy={asking} className="space-y-3" onSubmit={(event) => void submit(event)}>
            <label className="block text-xs font-semibold text-white/70" htmlFor="match-question">Your question</label>
            <textarea
              autoComplete="off"
              aria-describedby="match-question-count"
              className="min-h-24 w-full resize-y rounded-xl border border-white/10 bg-[#101719] px-3 py-3 text-sm text-white outline-none transition placeholder:text-white/60 focus:border-[#c9f26b]/60 focus:ring-2 focus:ring-[#c9f26b]/15 disabled:opacity-60"
              id="match-question"
              maxLength={500}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder="Ask about the score, a player, or this innings…"
              value={question}
              disabled={asking}
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[0.68rem] text-white/60" id="match-question-count">{question.length}/500 characters</span>
              <button className="rounded-lg bg-[#c9f26b] px-4 py-2.5 text-xs font-bold text-[#172019] transition hover:bg-[#d7f88b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b] disabled:cursor-wait disabled:opacity-60" disabled={asking || question.trim().length === 0} type="submit">
                {asking ? "Checking match data…" : "Ask question"}
              </button>
            </div>
          </form>

          <div className="flex flex-wrap gap-2" role="group" aria-label="Example questions">
            {examples.map((example) => (
              <button className="rounded-full border border-white/10 px-3 py-2 text-[0.68rem] text-white/60 transition hover:border-white/25 hover:text-white/85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b] disabled:opacity-50" disabled={asking} key={example} onClick={() => { setQuestion(example); setError(null); setAnswer(null); }} type="button">{example}</button>
            ))}
          </div>

          {error && <p className="rounded-xl border border-rose-300/20 bg-rose-400/[0.08] px-4 py-3 text-sm text-rose-100" role="alert">{error}</p>}
          {answer && <div className="rounded-xl border border-[#c9f26b]/15 bg-[#c9f26b]/[0.055] p-4" role="status" aria-live="polite" aria-atomic="true"><p className="text-[0.65rem] font-bold uppercase tracking-[0.16em] text-[#c9f26b]/75">Match answer</p><p className="mt-2 text-sm leading-6 text-white/90">{answer}</p></div>}
        </>
      )}
    </div>
  );
}
