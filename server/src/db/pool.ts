import { readFileSync } from "node:fs";
import { Pool } from "pg";
import type { PoolConfig } from "pg";
import type { AppConfig } from "../config/env.js";

const supportedSslModes = new Set([
  "allow",
  "disable",
  "no-verify",
  "prefer",
  "require",
  "verify-ca",
  "verify-full",
]);

export function createPoolConfig(config: AppConfig): PoolConfig {
  const connectionUrl = new URL(config.DATABASE_URL);
  const sslMode = connectionUrl.searchParams.get("sslmode")?.toLowerCase();
  const sslRootCertPath = connectionUrl.searchParams.get("sslrootcert");

  if (sslMode && !supportedSslModes.has(sslMode)) {
    throw new Error(`Unsupported PostgreSQL sslmode: ${sslMode}`);
  }

  connectionUrl.searchParams.delete("sslmode");
  connectionUrl.searchParams.delete("sslrootcert");

  let ssl: PoolConfig["ssl"];
  if (sslMode === "disable") {
    ssl = false;
  } else if (sslRootCertPath) {
    ssl = {
      ca: readFileSync(sslRootCertPath, "utf8"),
      rejectUnauthorized: true,
    };
  } else if (sslMode === "verify-ca" || sslMode === "verify-full") {
    ssl = { rejectUnauthorized: true };
  } else if (sslMode === "require" || sslMode === "no-verify" || sslMode === "allow" || sslMode === "prefer") {
    // PostgreSQL's `require` mode encrypts traffic without validating the CA.
    ssl = { rejectUnauthorized: false };
  } else if (config.NODE_ENV === "production") {
    ssl = { rejectUnauthorized: true };
  } else {
    ssl = false;
  }

  return {
    connectionString: connectionUrl.toString(),
    max: 5,
    ssl,
  };
}

export function createPool(config: AppConfig): Pool {
  const pool = new Pool(createPoolConfig(config));
  pool.on("connect", (client) => {
    // A checked-out client can emit a late socket error after its query callback
    // has already run, when pg-pool's temporary query listener is gone.
    client.on("error", (error: Error) => {
      console.warn("PostgreSQL client connection failed; the pool will replace it:", error.message);
    });
  });
  pool.on("error", (error: Error) => {
    // pg-pool has already removed this idle client; the next query can open a replacement.
    console.warn("PostgreSQL idle client disconnected; the pool discarded it:", error.message);
  });
  return pool;
}
