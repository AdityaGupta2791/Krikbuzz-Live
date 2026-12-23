export type UserRole = "fan" | "admin";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface AuthSession {
  token: string;
  user: AuthUser;
}

export interface SignupInput {
  email: string;
  password: string;
  name: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

const storageKey = "krikbuzz-live-session";

function isAuthUser(value: unknown): value is AuthUser {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  if (
    !("id" in value) ||
    !("email" in value) ||
    !("name" in value) ||
    !("role" in value)
  ) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    typeof value.email === "string" &&
    typeof value.name === "string" &&
    (value.role === "fan" || value.role === "admin")
  );
}

export function isAuthSession(value: unknown): value is AuthSession {
  return (
    typeof value === "object" &&
    value !== null &&
    "token" in value &&
    typeof value.token === "string" &&
    "user" in value &&
    isAuthUser(value.user)
  );
}

export function readStoredSession(): AuthSession | null {
  try {
    const rawSession = localStorage.getItem(storageKey);
    if (!rawSession) {
      return null;
    }

    const parsed: unknown = JSON.parse(rawSession);
    if (isAuthSession(parsed)) {
      return parsed;
    }
    localStorage.removeItem(storageKey);
  } catch {
    localStorage.removeItem(storageKey);
  }

  return null;
}

export function storeSession(session: AuthSession): void {
  localStorage.setItem(storageKey, JSON.stringify(session));
}

export function clearStoredSession(): void {
  localStorage.removeItem(storageKey);
}

function isErrorPayload(value: unknown): value is { error: { message: string } } {
  if (typeof value !== "object" || value === null || !("error" in value)) {
    return false;
  }
  const error = value.error;
  return (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
  );
}

async function postAuth(path: string, input: SignupInput | LoginInput): Promise<AuthSession> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw new Error(
      isErrorPayload(payload) ? payload.error.message : "Authentication request failed",
    );
  }
  if (!isAuthSession(payload)) {
    throw new Error("The server returned an invalid authentication response");
  }
  return payload;
}

export function signup(input: SignupInput): Promise<AuthSession> {
  return postAuth("/api/auth/signup", input);
}

export function login(input: LoginInput): Promise<AuthSession> {
  return postAuth("/api/auth/login", input);
}
