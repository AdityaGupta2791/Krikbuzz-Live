import { useState } from "react";
import type { FormEvent } from "react";
import { login, signup } from "../api/auth.js";
import type { AuthSession } from "../api/auth.js";

type AuthMode = "login" | "signup";
type Route = "/" | "/login" | "/signup";

interface AuthFormProps {
  mode: AuthMode;
  onAuthenticated: (session: AuthSession) => void;
  onNavigate: (route: Route) => void;
}

export function AuthForm({ mode, onAuthenticated, onNavigate }: AuthFormProps) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const isSignup = mode === "signup";

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const session = isSignup
        ? await signup({ name, email, password })
        : await login({ email, password });
      onAuthenticated(session);
    } catch (requestError: unknown) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "We couldn't complete the request. Try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#101719] px-5 py-10 text-[#f3f4ef] sm:px-8">
      <div className="mx-auto max-w-md">
        <button
          className="mb-10 flex items-center gap-3 rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#c9f26b]"
          onClick={() => onNavigate("/")}
          type="button"
        >
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#c9f26b] text-sm font-black text-[#172019]">KL</span>
          <span className="text-sm font-bold tracking-wide">Krikbuzz Live</span>
        </button>

        <section className="rounded-3xl border border-white/10 bg-white/[0.035] p-6 shadow-2xl shadow-black/20 sm:p-9">
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-[#c9f26b]">
            {isSignup ? "Join the match" : "Welcome back"}
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight">
            {isSignup ? "Create your account" : "Sign in"}
          </h1>
          <p className="mt-2 text-sm leading-6 text-white/55">
            {isSignup
              ? "Make predictions, join the chat and follow every moment."
              : "Sign in to continue to your matchday features."}
          </p>

          <form className="mt-8 space-y-5" onSubmit={(event) => void handleSubmit(event)}>
            {isSignup && (
              <label className="block text-sm font-medium text-white/80">
                Name
                <input
                  autoComplete="name"
                  className="mt-2 block w-full rounded-xl border border-white/10 bg-[#101719] px-4 py-3 text-white outline-none transition placeholder:text-white/60 focus:border-[#c9f26b]/70 focus:ring-2 focus:ring-[#c9f26b]/15"
                  maxLength={80}
                  name="name"
                  onChange={(event) => setName(event.target.value)}
                  required
                  value={name}
                />
              </label>
            )}

            <label className="block text-sm font-medium text-white/80">
              Email
              <input
                autoComplete="email"
                className="mt-2 block w-full rounded-xl border border-white/10 bg-[#101719] px-4 py-3 text-white outline-none transition placeholder:text-white/60 focus:border-[#c9f26b]/70 focus:ring-2 focus:ring-[#c9f26b]/15"
                maxLength={254}
                name="email"
                onChange={(event) => setEmail(event.target.value)}
                required
                type="email"
                value={email}
              />
            </label>

            <label className="block text-sm font-medium text-white/80">
              Password
              <input
                autoComplete={isSignup ? "new-password" : "current-password"}
                className="mt-2 block w-full rounded-xl border border-white/10 bg-[#101719] px-4 py-3 text-white outline-none transition placeholder:text-white/60 focus:border-[#c9f26b]/70 focus:ring-2 focus:ring-[#c9f26b]/15"
                minLength={6}
                name="password"
                onChange={(event) => setPassword(event.target.value)}
                required
                type="password"
                value={password}
              />
            </label>

            {error && (
              <p className="rounded-xl border border-rose-400/25 bg-rose-400/10 px-4 py-3 text-sm text-rose-200" role="alert">
                {error}
              </p>
            )}

            <button
              className="w-full rounded-xl bg-[#c9f26b] px-4 py-3 font-semibold text-[#172019] transition hover:bg-[#d7f88b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b] disabled:cursor-wait disabled:opacity-60"
              disabled={submitting}
              type="submit"
            >
              {submitting ? "Please wait…" : isSignup ? "Create account" : "Sign in"}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-white/55">
            {isSignup ? "Already have an account?" : "New to Krikbuzz Live?"}{" "}
            <button
              className="rounded-sm font-semibold text-[#c9f26b] underline decoration-[#c9f26b]/30 underline-offset-4 hover:decoration-[#c9f26b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9f26b]"
              onClick={() => onNavigate(isSignup ? "/login" : "/signup")}
              type="button"
            >
              {isSignup ? "Sign in" : "Create an account"}
            </button>
          </p>
        </section>
      </div>
    </main>
  );
}
