import { Pool } from "pg";
import type { AppConfig } from "../config/env.js";

export function createPool(config: AppConfig): Pool {
  return new Pool({
    connectionString: config.DATABASE_URL,
    max: 5,
    ssl: config.NODE_ENV === "production" ? { rejectUnauthorized: false } : false,
  });
}
