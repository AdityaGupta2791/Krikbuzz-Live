import { useEffect, useState } from "react";
import { AuthForm } from "../components/AuthForm.js";
import {
  clearStoredSession,
  readStoredSession,
  storeSession,
} from "../api/auth.js";
import type { AuthSession } from "../api/auth.js";
import { MatchCentre } from "../components/MatchCentre.js";

type HealthState = "checking" | "online" | "offline";
type Route = "/" | "/match/demo" | "/login" | "/signup";
type Page = "match" | "login" | "signup";

function pageFromPath(path: string): Page {
  if (path === "/login") {
    return "login";
  }
  if (path === "/signup") {
    return "signup";
  }
  return "match";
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
        className={`h-2 w-2 rounded-full ${health === "online" ? "bg-[#c9f26b]" : health === "offline" ? "bg-rose-400" : "animate-pulse motion-reduce:animate-none bg-amber-300"}`}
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

    if (window.location.pathname === "/") {
      window.history.replaceState({}, "", "/match/demo");
    }
    const handlePopState = () => {
      if (window.location.pathname === "/") {
        window.history.replaceState({}, "", "/match/demo");
      }
      setPage(pageFromPath(window.location.pathname));
    };
    window.addEventListener("popstate", handlePopState);
    void checkHealth();

    return () => {
      controller.abort();
      window.removeEventListener("popstate", handlePopState);
    };
  }, []);

  function navigate(route: Route): void {
    const destination = route === "/" ? "/match/demo" : route;
    if (window.location.pathname !== destination) {
      window.history.pushState({}, "", destination);
    }
    setPage(pageFromPath(destination));
  }

  function authenticate(authSession: AuthSession): void {
    storeSession(authSession);
    setSession(authSession);
    navigate("/match/demo");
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
    <main className="min-h-screen overflow-x-clip bg-[#101719] text-[#f3f4ef]">
      <div className="pointer-events-none fixed -right-36 -top-44 h-[34rem] w-[34rem] rounded-full bg-[#c9f26b]/10 blur-3xl" />
      <div className="pointer-events-none fixed -bottom-72 -left-40 h-[38rem] w-[38rem] rounded-full bg-[#84b7a7]/10 blur-3xl" />

      <div className="relative mx-auto flex min-h-screen w-full max-w-7xl flex-col px-5 sm:px-8 lg:px-12">
        <a
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-[#c9f26b] focus:px-4 focus:py-3 focus:font-semibold focus:text-[#172019] focus:outline-2 focus:outline-offset-2 focus:outline-white"
          href="#match-centre"
        >
          Skip to match content
        </a>
        <header className="flex items-center justify-between gap-4 border-b border-white/10 py-6">
            <a className="flex items-center gap-3 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#c9f26b]" href="/match/demo" aria-label="Krikbuzz Live match centre" onClick={(event) => { event.preventDefault(); navigate("/match/demo"); }}>
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#c9f26b] text-sm font-black tracking-tight text-[#172019]">
              KL
            </span>
            <span>
              <span className="block text-sm font-bold tracking-wide">Krikbuzz</span>
              <span className="block text-[0.65rem] font-semibold uppercase tracking-[0.24em] text-white/60">Live</span>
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

        <MatchCentre
          matchId="demo"
          onNavigate={navigate}
          onUnauthorized={logout}
          session={session}
        />

        <footer className="flex items-center justify-between border-t border-white/10 py-5 text-[0.65rem] uppercase tracking-[0.18em] text-white/60 sm:hidden" aria-live="polite">
          <span>Krikbuzz Live</span>
          <span>{healthLabel}</span>
        </footer>
      </div>
    </main>
  );
}
