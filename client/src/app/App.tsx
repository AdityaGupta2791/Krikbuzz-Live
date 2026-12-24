import { useEffect, useState } from "react";
import { AuthForm } from "../components/AuthForm.js";
import {
  clearStoredSession,
  readStoredSession,
  storeSession,
} from "../api/auth.js";
import type { AuthSession } from "../api/auth.js";

type HealthState = "checking" | "online" | "offline";
type Route = "/" | "/login" | "/signup";
type Page = "home" | "login" | "signup";

function pageFromPath(path: string): Page {
  if (path === "/login") {
    return "login";
  }
  if (path === "/signup") {
    return "signup";
  }
  return "home";
}

function HealthIndicator({ health }: { health: HealthState }) {
  const healthLabel = {
    checking: "Checking service",
    online: "Service online",
    offline: "Service unavailable",
  }[health];

  return (
    <div className="hidden items-center gap-2 rounded-full border border-white/10 bg-white/[0.035] px-3 py-2 text-xs text-white/60 sm:flex" aria-live="polite">
      <span
        aria-hidden="true"
        className={`h-2 w-2 rounded-full ${health === "online" ? "bg-[#c9f26b]" : health === "offline" ? "bg-rose-400" : "animate-pulse bg-amber-300"}`}
      />
      {healthLabel}
    </div>
  );
}

export default function App() {
  const [health, setHealth] = useState<HealthState>("checking");
  const [page, setPage] = useState<Page>(() => pageFromPath(window.location.pathname));
  const [session, setSession] = useState<AuthSession | null>(() => readStoredSession());

  useEffect(() => {
    const controller = new AbortController();

    async function checkHealth(): Promise<void> {
      try {
        const response = await fetch("/api/health", { signal: controller.signal });
        if (!response.ok) {
          throw new Error("Health request failed");
        }

        const payload = (await response.json()) as { status?: string };
        setHealth(payload.status === "ok" ? "online" : "offline");
      } catch {
        if (!controller.signal.aborted) {
          setHealth("offline");
        }
      }
    }

    const handlePopState = () => setPage(pageFromPath(window.location.pathname));
    window.addEventListener("popstate", handlePopState);
    void checkHealth();

    return () => {
      controller.abort();
      window.removeEventListener("popstate", handlePopState);
    };
  }, []);

  function navigate(route: Route): void {
    if (window.location.pathname !== route) {
      window.history.pushState({}, "", route);
    }
    setPage(pageFromPath(route));
  }

  function authenticate(authSession: AuthSession): void {
    storeSession(authSession);
    setSession(authSession);
    navigate("/");
  }

  function logout(): void {
    clearStoredSession();
    setSession(null);
  }

  if (page === "login" || page === "signup") {
    return <AuthForm key={page} mode={page} onAuthenticated={authenticate} onNavigate={navigate} />;
  }

  const healthLabel = {
    checking: "Checking service",
    online: "Service online",
    offline: "Service unavailable",
  }[health];

  return (
    <main className="min-h-screen overflow-hidden bg-[#101719] text-[#f3f4ef]">
      <div className="pointer-events-none absolute -right-36 -top-44 h-[34rem] w-[34rem] rounded-full bg-[#c9f26b]/10 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-72 -left-40 h-[38rem] w-[38rem] rounded-full bg-[#84b7a7]/10 blur-3xl" />

      <div className="relative mx-auto flex min-h-screen w-full max-w-7xl flex-col px-5 sm:px-8 lg:px-12">
        <header className="flex items-center justify-between gap-4 border-b border-white/10 py-6">
          <a className="flex items-center gap-3 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#c9f26b]" href="/" aria-label="Krikbuzz Live home">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#c9f26b] text-sm font-black tracking-tight text-[#172019]">
              KL
            </span>
            <span>
              <span className="block text-sm font-bold tracking-wide">Krikbuzz</span>
              <span className="block text-[0.65rem] font-semibold uppercase tracking-[0.24em] text-white/45">Live</span>
            </span>
          </a>

          <div className="flex items-center gap-3 sm:gap-5">
            <HealthIndicator health={health} />
            {session ? (
              <div className="flex items-center gap-3 text-sm">
                <span className="hidden max-w-32 truncate text-white/65 sm:inline">{session.user.name}</span>
                <button
                  className="rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-white/75 transition hover:border-white/35 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b]"
                  onClick={logout}
                  type="button"
                >
                  Log out
                </button>
              </div>
            ) : (
              <nav aria-label="Account" className="flex items-center gap-3 text-xs font-semibold sm:gap-5 sm:text-sm">
                <a
                  className="text-white/70 transition hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#c9f26b]"
                  href="/login"
                  onClick={(event) => {
                    event.preventDefault();
                    navigate("/login");
                  }}
                >
                  Sign in
                </a>
                <a
                  className="rounded-lg bg-[#c9f26b] px-3 py-2 text-[#172019] transition hover:bg-[#d7f88b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b] sm:px-4"
                  href="/signup"
                  onClick={(event) => {
                    event.preventDefault();
                    navigate("/signup");
                  }}
                >
                  Sign up
                </a>
              </nav>
            )}
          </div>
        </header>

        <section className="flex flex-1 flex-col justify-center py-16 sm:py-20">
          <div className="max-w-3xl">
            <div className="mb-7 flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.25em] text-[#c9f26b]">
              <span className="h-px w-8 bg-[#c9f26b]/70" />
              Cricket, as it happens
            </div>
            <h1 className="max-w-3xl text-5xl font-semibold leading-[0.98] tracking-[-0.055em] sm:text-7xl lg:text-8xl">
              Every ball.
              <br />
              <span className="font-serif font-normal italic text-[#c9f26b]">Every moment.</span>
            </h1>
            <p className="mt-8 max-w-xl text-base leading-7 text-white/60 sm:text-lg sm:leading-8">
              A live match centre is taking shape. Follow the score, catch every delivery and share the moments that make the game.
            </p>

            <div className="mt-12 inline-flex items-center gap-4 rounded-2xl border border-white/10 bg-white/[0.035] px-5 py-4">
              <span className="grid h-10 w-10 place-items-center rounded-full bg-white/[0.07] text-[#c9f26b]" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.7">
                  <path d="M12 3v18M3 12h18" strokeLinecap="round" />
                </svg>
              </span>
              <span>
                <span className="block text-sm font-semibold">
                  {session ? `Good to see you, ${session.user.name}` : "Match centre foundation"}
                </span>
                <span className="mt-1 block text-xs text-white/45">
                  {session
                    ? "Your account is ready for the matchday features."
                    : "Scoreboard, live feed and fan features are next."}
                </span>
              </span>
            </div>
          </div>

          <div className="mt-20 grid gap-5 border-t border-white/10 pt-6 text-xs text-white/40 sm:grid-cols-3">
            <p className="uppercase tracking-[0.18em]">01 <span className="ml-2 normal-case tracking-normal text-white/65">A score you can trust</span></p>
            <p className="uppercase tracking-[0.18em]">02 <span className="ml-2 normal-case tracking-normal text-white/65">Every delivery, in order</span></p>
            <p className="uppercase tracking-[0.18em]">03 <span className="ml-2 normal-case tracking-normal text-white/65">Made for the matchday</span></p>
          </div>
        </section>

        <footer className="flex items-center justify-between border-t border-white/10 py-5 text-[0.65rem] uppercase tracking-[0.18em] text-white/35 sm:hidden" aria-live="polite">
          <span>Krikbuzz Live</span>
          <span>{healthLabel}</span>
        </footer>
      </div>
    </main>
  );
}
