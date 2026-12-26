import { fileURLToPath } from "node:url";
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { PoolClient } from "pg";
import { loadConfig } from "../src/config/env.js";
import { createPool, createPoolConfig } from "../src/db/pool.js";

function configFor(databaseUrl: string) {
  return loadConfig({
    ADMIN_EMAIL: "admin@example.com",
    ADMIN_PASSWORD: "test-admin-password",
    DATABASE_URL: databaseUrl,
    JWT_SECRET: "pool-test-secret-with-at-least-thirty-two-characters",
    NODE_ENV: "development",
  });
}

describe("PostgreSQL SSL configuration", () => {
  it("keeps sslmode=require encrypted without letting pg rewrite its semantics", () => {
    const poolConfig = createPoolConfig(
      configFor("postgresql://user:pass@db.example.com:5432/postgres?sslmode=require"),
    );

    expect(poolConfig.connectionString).not.toContain("sslmode=");
    expect(poolConfig.ssl).toEqual({ rejectUnauthorized: false });
  });

  it("enables certificate verification when a root certificate is supplied", () => {
    const query = new URLSearchParams({
      sslmode: "verify-full",
      sslrootcert: fileURLToPath(import.meta.url),
    });
    const poolConfig = createPoolConfig(
      configFor(`postgresql://user:pass@db.example.com:5432/postgres?${query.toString()}`),
    );

    expect(poolConfig.connectionString).not.toContain("sslmode=");
    expect(poolConfig.connectionString).not.toContain("sslrootcert=");
    expect(poolConfig.ssl).toMatchObject({
      ca: expect.any(String),
      rejectUnauthorized: true,
    });
  });
});

describe("PostgreSQL pool connection errors", () => {
  it("handles a late error from a checked-out client without crashing the process", async () => {
    const pool = createPool(configFor("postgresql://user:pass@db.example.com:5432/postgres"));
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const client = new EventEmitter() as PoolClient;
    const connectionError = new Error("read ECONNRESET");

    pool.emit("connect", client);

    expect(() => client.emit("error", connectionError)).not.toThrow();
    expect(warning).toHaveBeenCalledWith(
      "PostgreSQL client connection failed; the pool will replace it:",
      "read ECONNRESET",
    );

    await pool.end();
  });

  it("logs and handles an idle client disconnect without crashing the process", async () => {
    const pool = createPool(configFor("postgresql://user:pass@db.example.com:5432/postgres"));
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const connectionError = new Error("read ECONNRESET");

    expect(() => pool.emit("error", connectionError)).not.toThrow();
    expect(warning).toHaveBeenCalledWith(
      "PostgreSQL idle client disconnected; the pool discarded it:",
      "read ECONNRESET",
    );

    await pool.end();
  });
});
